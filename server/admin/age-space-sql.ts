import { AGE_SPACES } from "@shared/age-space";

/**
 * The ONLY place Teen/Adult space rules are expressed as SQL for the admin
 * console. Every read filter, count and native-action guard is built from these
 * pieces, so "what counts as the same space" cannot drift between files.
 *
 * Fail-closed by construction: SQL three-valued logic means a NULL, empty,
 * under-16 or otherwise unrecognised label never satisfies `IN (...)` and never
 * equals anything, so such a row is never "known" and never "the same".
 *
 * The database-side guards in drizzle/migrations/0011_native_age_space_guards.sql
 * implement the same rules inside the native_* functions (they cannot import
 * this module); scripts/rehearse-age-space.ts and the database-backed suite in
 * tests/integration prove both layers agree.
 */

const KNOWN_SPACE_LITERALS = AGE_SPACES.map(space => `'${space}'`).join(",");

/** Predicate: the expression holds a recognised space ('teen' or 'adult'). */
export function knownSpaceSql(expression: string): string {
  return `${expression} IN (${KNOWN_SPACE_LITERALS})`;
}

/** Predicate: both expressions hold the SAME recognised space. */
export function sameSpaceSql(left: string, right: string): string {
  return `(${knownSpaceSql(left)} AND ${left} = ${right})`;
}

/**
 * Scalar: the space a post lives in. A circle post is in its circle's space
 * only when its author has the same space; a post with no circle is in its
 * author's space. NULL means "unknown or mismatched".
 */
export function postSpaceSql(
  post: string,
  circle: string,
  authorProfile: string
): string {
  return `CASE WHEN ${post}."circleId" IS NULL THEN ${authorProfile}."ageSpace"
       WHEN ${sameSpaceSql(`${authorProfile}."ageSpace"`, `${circle}."ageSpace"`)} THEN ${circle}."ageSpace" END`;
}

/** Scalar: the space a stream lives in (host space, equal to its circle's if any). */
export function streamSpaceSql(
  stream: string,
  circle: string,
  hostProfile: string
): string {
  return `CASE WHEN ${stream}."circleId" IS NULL THEN ${hostProfile}."ageSpace"
       WHEN ${sameSpaceSql(`${hostProfile}."ageSpace"`, `${circle}."ageSpace"`)} THEN ${circle}."ageSpace" END`;
}

/**
 * Scalar subquery: how many of a user's posts/memberships sit in the same
 * space as the user. Used so a person's counts never include the other space.
 */
export function sameSpacePostCountSql(user: string, profile: string): string {
  return `(SELECT count(*)::int FROM circles_app.posts po
            LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
            WHERE po."authorId" = ${user}.id
              AND ${knownSpaceSql(postSpaceSql("po", "pc", profile))})`;
}

export function sameSpaceMembershipCountSql(
  user: string,
  profile: string
): string {
  return `(SELECT count(*)::int FROM circles_app.memberships m
            JOIN circles_app.circles mc ON mc.id = m."circleId"
            WHERE m."userId" = ${user}.id
              AND ${sameSpaceSql(`${profile}."ageSpace"`, 'mc."ageSpace"')})`;
}
