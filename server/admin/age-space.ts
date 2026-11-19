import { AGE_SPACE_CONTRACT } from "@shared/age-space";
import {
  knownSpaceSql,
  postSpaceSql,
  sameSpaceSql,
  streamSpaceSql,
} from "./age-space-sql";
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
  circle: `SELECT ${knownSpaceSql('c."ageSpace"')} AS allowed /* age-space-guard:circle */
     FROM circles_app.circles c WHERE c.id = $1::int`,
  post: `SELECT ${knownSpaceSql(postSpaceSql("po", "c", "ap"))} AS allowed /* age-space-guard:post */
     FROM circles_app.posts po
     LEFT JOIN circles_app.circles c ON c.id = po."circleId"
     LEFT JOIN circles_app.profiles ap ON ap."userId" = po."authorId"
     WHERE po.id = $1::int`,
  stream: `SELECT ${knownSpaceSql(streamSpaceSql("s", "c", "hp"))} AS allowed /* age-space-guard:stream */
     FROM circles_app.streams s
     LEFT JOIN circles_app.circles c ON c.id = s."circleId"
     LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"
     WHERE s.id = $1::int`,
  case: `SELECT ${knownSpaceSql('c."ageSpace"')} AS allowed /* age-space-guard:case */
     FROM circles_app."moderationCases" mc
     JOIN circles_app.circles c ON c.id = mc."circleId"
     WHERE mc.id = $1::int`,
};

type GuardRun = (sql: string, values: readonly unknown[]) => Promise<Row[]>;

/** Denies when the target EXISTS and the guard query does not allow it. */
async function denyUnlessAllowed(
  run: GuardRun,
  sql: string,
  values: readonly unknown[]
): Promise<void> {
  const rows = await run(sql, values);
  if (rows.length && rows[0]?.allowed !== true) throw ageSpaceDenied();
}

/**
 * Denies a scoped read when the selected circle/post/stream/case has no
 * established space. A missing target is left to the existing authority checks
 * (they already deny or return nothing); only an EXISTING target with an
 * unknown or mismatched space is refused here.
 */
export async function assertReadScopeAgeSpace(
  scope: AgeSpaceResource,
  run: GuardRun
): Promise<void> {
  await denyUnlessAllowed(run, SCOPE_SQL[scope.resource], [scope.resourceId]);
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
 * Every guard query returns at most one row with a boolean `allowed`, computed
 * by the shared SQL pieces in ./age-space-sql. No row means the target does not
 * exist; the native operation then reports its own not-found error.
 */
const NATIVE_GUARD_SQL = {
  profile: `SELECT ${knownSpaceSql('p."ageSpace"')} AS allowed /* age-space-guard:profile */
     FROM circles_app.profiles p WHERE p."userId" = $1::int`,
  circle: `SELECT ${knownSpaceSql('c."ageSpace"')} AS allowed /* age-space-guard:circle-action */
     FROM circles_app.circles c WHERE c.id = $1::int`,
  pin: `SELECT ${sameSpaceSql('ap."ageSpace"', 'c."ageSpace"')} AS allowed /* age-space-guard:pin */
     FROM circles_app.posts po
     JOIN circles_app.circles c ON c.id = $1::int
     LEFT JOIN circles_app.profiles ap ON ap."userId" = po."authorId"
     WHERE po.id = $2::int`,
  membership: `SELECT ${sameSpaceSql('p."ageSpace"', 'c."ageSpace"')} AS allowed /* age-space-guard:membership */
     FROM circles_app.circles c
     LEFT JOIN circles_app.profiles p ON p."userId" = $2::int
     WHERE c.id = $1::int`,
  // The runtime role cannot read moderationCases.subjectUserId (protected), so
  // the case is checked through its circle and its source post's author. The
  // native function itself also checks the subject (see migration 0011).
  moderation: `SELECT ${knownSpaceSql('c."ageSpace"')}
           AND (mc."postId" IS NULL OR ${sameSpaceSql('pa."ageSpace"', 'c."ageSpace"')}) AS allowed /* age-space-guard:moderation */
     FROM circles_app."moderationCases" mc
     JOIN circles_app.circles c ON c.id = mc."circleId"
     LEFT JOIN circles_app.posts po ON po.id = mc."postId"
     LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"
     WHERE mc.id = $2::int AND mc."circleId" = $1::int`,
} as const;

/**
 * Denies a native admin action unless every involved subject has a known space
 * and shares the circle's space. Missing targets fall through to the native
 * operation, which reports its own not-found error.
 */
export async function assertNativeActionAgeSpace(
  input: NativeGuardInput,
  run: GuardRun
): Promise<void> {
  switch (input.type) {
    case "profile.correct":
      return denyUnlessAllowed(run, NATIVE_GUARD_SQL.profile, [input.userId]);
    case "circle": {
      const circle = await run(NATIVE_GUARD_SQL.circle, [input.circleId]);
      if (!circle.length) return;
      if (circle[0]?.allowed !== true) throw ageSpaceDenied();
      if (input.pinnedPostId)
        await denyUnlessAllowed(run, NATIVE_GUARD_SQL.pin, [
          input.circleId,
          input.pinnedPostId,
        ]);
      return;
    }
    case "membership":
      return denyUnlessAllowed(run, NATIVE_GUARD_SQL.membership, [
        input.circleId,
        input.userId,
      ]);
    case "moderation":
      return denyUnlessAllowed(run, NATIVE_GUARD_SQL.moderation, [
        input.circleId,
        input.caseId,
      ]);
    case "stream":
      return denyUnlessAllowed(run, SCOPE_SQL.stream, [input.streamId]);
  }
}
