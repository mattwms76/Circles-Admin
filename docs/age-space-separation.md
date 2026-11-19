# Teen Space / Adult Space separation (Phase 1)

Status: implemented fail-closed against an **assumed** column contract. The
column names below have NOT been confirmed against the real mobile database and
must be confirmed by Matthew before this ships.

## Why this exists

Circles keeps Teen Space (16-17) and Adult Space (18+) apart and excludes
under-16s. The audit found the admin console had no concept of age space at all:
an operator could list, search and act on people and circles from both spaces in
one view, and approve a member into a circle of the other space. Neither the
pinned mobile schema (2026-10-24) nor the live `circles_app` catalog (read-only
inspection, 2026-11-19) contains any age or space field, so there was nothing to
filter on.

## Assumed contract (needs confirmation)

| Where                  | Column       | Type       | Values            |
| ---------------------- | ------------ | ---------- | ----------------- |
| `circles_app.profiles` | `"ageSpace"` | varchar(8) | `teen` \| `adult` |
| `circles_app.circles`  | `"ageSpace"` | varchar(8) | `teen` \| `adult` |

Anything other than exactly `teen` or `adult` (NULL, empty, `under16`, any other
label, a missing profile row) is **unknown** and is treated as deny/filter. The
contract lives in `shared/age-space.ts`; the proposed mobile-side DDL is in
`integration/proposed-mobile-age-space.sql` (**not applied anywhere**); the
runtime read grants are in `drizzle/migrations/0007_age_space_read_grants.sql`.

## Behaviour

- **Source readiness** requires both columns (type/length checked, optional
  `*_age_space_check` constraints tolerated). Until they exist, readiness fails
  and live source reads return 503 rather than showing unseparated data.
  This is the intended fail-closed consequence.
- **Directories** (users, profiles, circles, posts, memberships, streams, cases
  where the parent container is known): rows with an unknown space are
  filtered out; counts and totals use the same filter.
- **Scoped reads** (by circle/post/stream/profile id): a container with an
  unknown space returns 403; circle-scoped lists only include people whose
  space matches the circle's.
- **Native actions** (membership approve/role/remove, profile correction,
  circle actions, pins, moderation, stream force-end): two independent layers.
  1. The server guard runs _before_ the approved SECURITY DEFINER function is
     called. Unknown, under-16 or mismatched spaces are denied with 403 and
     nothing is written to the source or the audit log.
  2. **Migration `0011_native_age_space_guards.sql`** puts the same rule inside
     the nine runtime-callable `native_*` functions, so a caller that skips the
     server (a future bug, a hand-run `psql` as the runtime role) is refused by
     the database with `NATIVE_FORBIDDEN`, before any write. It also checks the
     moderation case _subject_, which only the sealed executor can read.
- **Review handoffs** require the circle to have a known space.
- **One source of truth for the rule.** `server/admin/age-space-sql.ts` builds
  every read filter, count and guard (`knownSpaceSql`, `sameSpaceSql`,
  `postSpaceSql`, `streamSpaceSql`). Per-person counts on the user list
  (`postCount`, `circleCount`) only count posts/circles in the person's own
  space.

### How 0011 respects the hash lock

`integration/circles-admin-security-install.sql` (SHA-256 `db5ba7c6…a44e5`)
and the reviewed `004_native_application_binding.sql` are **not edited** (the
rehearsal still refuses a differing installer hash). 0011 is a new migration
that runs after 004 and 0007. Each function body is 004's body verbatim plus
marked `age_space_guard` blocks. It adds **no function, grant or role**: the
sealed executor already has table-level `SELECT` on the tables involved, and
004's closed callable-helper allowlist is unchanged (the postflight proves the
executor still owns exactly 12 functions, ACLs and `search_path` are intact, and
every action carries its guard). **0011 has not been applied to any real
database**; it is rehearsed only on a disposable local PostgreSQL 17.

## Verification

- `server/admin/age-space.test.ts` (mock-based unit tests of the guard wiring).
- `tests/integration/age-space-database.test.ts` (**database-backed**, real
  PostgreSQL 17): the SQL pieces over a truth table; every native function
  called directly as the runtime role must refuse cross-space / unknown /
  under-16 targets with no source effect and no audit row; same-space actions
  still succeed; the sealed-function contract still holds; user counts never
  cross spaces. It builds a throwaway cluster in `/tmp` with no TCP listener
  (`scripts/fixture-postgres.sh`). Set `POSTGRES_BIN` to a PostgreSQL 17 `bin`
  directory; without the binaries the suite is **skipped** and says so in its
  name. Dropping 0011 from the fixture makes 7 of its 13 tests fail.
- `scripts/rehearse-age-space.ts` (real-PostgreSQL checks through the server
  paths, wired into `scripts/rehearse-admin.sh`).
- CI: `docs/proposed-ci-rehearse-postgres.yml` also runs the database-backed
  suite (workflow files cannot be pushed with the current token; paste it into
  `.github/workflows/security.yml` to activate).

## Known residual gaps

1. **Per-person space checks stop where the runtime role is blind.** The admin
   runtime role (and the sealed executor) deliberately cannot SELECT
   `reports.reporterId`, `follows.*`, reaction/bookmark/viewer/chat `userId`
   or `comments.authorId`. What _can_ be checked per person is now checked:
   members, pinned-post authors, case source-post authors, case subjects (in
   the database, via the executor), stream hosts, reviewers and the people in
   user/circle counts. The people behind reports, follows, reactions,
   bookmarks, viewers and comments cannot be identified, so those rows can only
   be checked through their parent post/stream/circle space.
2. **Counts of reactions, comments, viewers, bookmarks and follows are not
   split by the _reactor's_ space** for the same reason, and four global
   aggregates (follows, activity items, uploads, host leases) cover both spaces
   combined; their on-screen notices now say so. Closing this needs either a
   reviewed definer function that returns only same-space counts (new executor
   grants plus a change to 004's sealed allowlist, i.e. a new owner-approved
   artifact) or enforcement in the mobile app/database.
3. `membership.remove` of an already mismatched member is denied (fail-closed)
   in both layers, although removing such members is arguably the right
   remediation; **awaiting Matthew's decision**, unchanged.
4. No optional "space" selector in the UI.
5. Under-16 accounts, if they exist, rely on the mobile app writing a
   non-`teen`/`adult` label (or NULL); the console cannot compute age from data
   it does not have.
