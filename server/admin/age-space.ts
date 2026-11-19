import { AGE_SPACE_CONTRACT, isKnownAgeSpace } from "@shared/age-space";
import { AdminServiceError } from "./service";

type Row = Record<string, unknown>;

/**
 * Teen Space / Adult Space separation for admin reads and native actions.
 *
 * Every rule is fail-closed: a subject is usable only when its `ageSpace` is
 * exactly 'teen' or 'adult', and a subject that belongs to a circle (or to a
 * post/stream inside one) must have the SAME space as that circle. NULL,
 * under-16 or unrecognised labels never match, because `NULL IN (...)` and
 * `NULL = x` are not true. See shared/age-space.ts for the assumed contract.
 */

/** SQL predicate: expression holds a recognised space. */
export function knownSpaceSql(expression: string): string {
  return `${expression} IN ('teen','adult')`;
}

/**
 * SQL scalar: the space a post lives in. A circle post is in its circle's space
 * only when its author has the same space; a post with no circle is in its
 * author's space. NULL means "unknown or mismatched".
 */
export function postSpaceSql(
  post: string,
  circle: string,
  authorProfile: string
): string {
  return `CASE WHEN ${post}."circleId" IS NULL THEN ${authorProfile}."ageSpace"
       WHEN ${authorProfile}."ageSpace" = ${circle}."ageSpace" THEN ${circle}."ageSpace" END`;
}

/** SQL scalar: the space a stream lives in (host space, equal to its circle's if any). */
export function streamSpaceSql(
  stream: string,
  circle: string,
  hostProfile: string
): string {
  return `CASE WHEN ${stream}."circleId" IS NULL THEN ${hostProfile}."ageSpace"
       WHEN ${hostProfile}."ageSpace" = ${circle}."ageSpace" THEN ${circle}."ageSpace" END`;
}

const OUTSIDE_SPACE = "This record is outside an established age space";

export function ageSpaceDenied(): AdminServiceError {
  // Deliberately generic: it must not reveal a person's age or which space.
  return new AdminServiceError(403, OUTSIDE_SPACE);
}

export type AgeSpaceResource = {
  resource: "circle" | "post" | "stream" | "case";
  resourceId: number;
};

const SCOPE_SQL: Record<AgeSpaceResource["resource"], string> = {
  circle: `SELECT c."ageSpace" AS space /* age-space-guard:circle */
     FROM circles_app.circles c WHERE c.id = $1::int`,
  post: `SELECT ${postSpaceSql("po", "c", "ap")} AS space /* age-space-guard:post */
     FROM circles_app.posts po
     LEFT JOIN circles_app.circles c ON c.id = po."circleId"
     LEFT JOIN circles_app.profiles ap ON ap."userId" = po."authorId"
     WHERE po.id = $1::int`,
  stream: `SELECT ${streamSpaceSql("s", "c", "hp")} AS space /* age-space-guard:stream */
     FROM circles_app.streams s
     LEFT JOIN circles_app.circles c ON c.id = s."circleId"
     LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"
     WHERE s.id = $1::int`,
  case: `SELECT c."ageSpace" AS space /* age-space-guard:case */
     FROM circles_app."moderationCases" mc
     JOIN circles_app.circles c ON c.id = mc."circleId"
     WHERE mc.id = $1::int`,
};

/**
 * Denies a scoped read when the selected circle/post/stream/case has no
 * established space. A missing target is left to the existing authority checks
 * (they already deny or return nothing); only an EXISTING target with an
 * unknown or mismatched space is refused here.
 */
export async function assertReadScopeAgeSpace(
  scope: AgeSpaceResource,
  run: (sql: string, values: readonly unknown[]) => Promise<Row[]>
): Promise<void> {
  const rows = await run(SCOPE_SQL[scope.resource], [scope.resourceId]);
  if (rows.length && !isKnownAgeSpace(rows[0]?.space)) throw ageSpaceDenied();
}

/**
 * Source readiness: the assumed columns must exist with the expected type. A
 * missing column makes live source reads unavailable (fail closed) rather than
 * silently treating everyone as one space.
 */
export function ageSpaceContractIssues(columns: readonly Row[]): string[] {
  const issues: string[] = [];
  for (const table of AGE_SPACE_CONTRACT.tables) {
    const column = columns.find(
      row => row.table_name === table && row.name === AGE_SPACE_CONTRACT.column
    );
    if (!column) {
      issues.push(
        `${table}.${AGE_SPACE_CONTRACT.column}: missing column required for Teen/Adult age-space separation`
      );
      continue;
    }
    if (
      String(column.type) !== AGE_SPACE_CONTRACT.type ||
      String(column.udt_name) !== AGE_SPACE_CONTRACT.udtName ||
      Number(column.max_length) !== AGE_SPACE_CONTRACT.maxLength
    ) {
      issues.push(
        `${table}.${AGE_SPACE_CONTRACT.column}: type differs from the age-space contract`
      );
    }
  }
  return issues;
}

export function isAgeSpaceColumn(table: string, column: string): boolean {
  return (
    column === AGE_SPACE_CONTRACT.column &&
    (AGE_SPACE_CONTRACT.tables as readonly string[]).includes(table)
  );
}

export function isAgeSpaceConstraint(
  table: string,
  constraint: string
): boolean {
  return (AGE_SPACE_CONTRACT.allowedConstraints[table] ?? []).includes(
    constraint
  );
}

type NativeGuardInput =
  | { type: "profile.correct"; userId: number }
  | { type: "circle"; circleId: number; pinnedPostId?: number | null }
  | { type: "membership"; circleId: number; userId: number }
  | { type: "moderation"; circleId: number; caseId: number }
  | { type: "stream"; streamId: number };

/**
 * Denies a native admin action unless every involved subject has a known space
 * and shares the circle's space. Missing targets fall through to the native
 * operation, which reports its own not-found error.
 */
export async function assertNativeActionAgeSpace(
  input: NativeGuardInput,
  run: (sql: string, values: readonly unknown[]) => Promise<Row[]>
): Promise<void> {
  switch (input.type) {
    case "profile.correct": {
      const rows = await run(
        `SELECT p."ageSpace" AS space /* age-space-guard:profile */
         FROM circles_app.profiles p WHERE p."userId" = $1::int`,
        [input.userId]
      );
      if (rows.length && !isKnownAgeSpace(rows[0]?.space))
        throw ageSpaceDenied();
      return;
    }
    case "circle": {
      const rows = await run(
        `SELECT c."ageSpace" AS space /* age-space-guard:circle-action */
         FROM circles_app.circles c WHERE c.id = $1::int`,
        [input.circleId]
      );
      if (rows.length && !isKnownAgeSpace(rows[0]?.space))
        throw ageSpaceDenied();
      if (rows.length && input.pinnedPostId) {
        const post = await run(
          `SELECT ap."ageSpace" AS space, c."ageSpace" AS circle_space /* age-space-guard:pin */
           FROM circles_app.posts po
           JOIN circles_app.circles c ON c.id = $1::int
           LEFT JOIN circles_app.profiles ap ON ap."userId" = po."authorId"
           WHERE po.id = $2::int`,
          [input.circleId, input.pinnedPostId]
        );
        if (
          post.length &&
          (!isKnownAgeSpace(post[0]?.space) ||
            post[0]?.space !== post[0]?.circle_space)
        )
          throw ageSpaceDenied();
      }
      return;
    }
    case "membership": {
      const rows = await run(
        `SELECT c."ageSpace" AS circle_space, p."ageSpace" AS user_space /* age-space-guard:membership */
         FROM circles_app.circles c
         LEFT JOIN circles_app.profiles p ON p."userId" = $2::int
         WHERE c.id = $1::int`,
        [input.circleId, input.userId]
      );
      if (
        rows.length &&
        (!isKnownAgeSpace(rows[0]?.circle_space) ||
          rows[0]?.user_space !== rows[0]?.circle_space)
      )
        throw ageSpaceDenied();
      return;
    }
    case "moderation": {
      // The runtime role cannot read moderationCases.subjectUserId (protected),
      // so the case is checked through its circle and its source post's author.
      const rows = await run(
        `SELECT c."ageSpace" AS circle_space, mc."postId" AS post_id,
           pa."ageSpace" AS post_space /* age-space-guard:moderation */
         FROM circles_app."moderationCases" mc
         JOIN circles_app.circles c ON c.id = mc."circleId"
         LEFT JOIN circles_app.posts po ON po.id = mc."postId"
         LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
         WHERE mc.id = $2::int AND mc."circleId" = $1::int`,
        [input.circleId, input.caseId]
      );
      const row = rows[0];
      if (!row) return;
      if (!isKnownAgeSpace(row.circle_space)) throw ageSpaceDenied();
      if (row.post_id !== null && row.post_space !== row.circle_space)
        throw ageSpaceDenied();
      return;
    }
    case "stream": {
      const rows = await run(SCOPE_SQL.stream, [input.streamId]);
      if (rows.length && !isKnownAgeSpace(rows[0]?.space))
        throw ageSpaceDenied();
      return;
    }
  }
}
