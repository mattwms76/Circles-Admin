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
  circle actions, pins, moderation): a guard runs _before_ the approved
  SECURITY DEFINER function is called. Unknown, under-16 or mismatched spaces
  are denied with 403 and nothing is written to the source or the audit log.
- **Review handoffs** require the circle to have a known space.
- The immutable approved installer
  (`integration/circles-admin-security-install.sql`) is untouched, so the guard
  is enforced in TypeScript, not inside those SQL functions.

## Verification

- `server/admin/age-space.test.ts` (48 unit tests, including a test that none of
  the protected identity columns are referenced).
- `scripts/rehearse-age-space.ts` (9 real-PostgreSQL checks on a disposable
  cluster, wired into `scripts/rehearse-admin.sh`).

## Known residual gaps

1. The runtime role cannot SELECT protected identity columns
   (`reports.reporterId`, `follows.*`, reaction/bookmark/viewer/chat `userId`,
   `comments.authorId`, `moderationCases.subjectUserId`). Per-person space checks
   on those are therefore impossible here; only the parent container is
   guarded. Closing this needs definer helper functions or enforcement in the
   mobile app/database.
2. Aggregate counts of reactions, comments, viewers and follows are not
   space-filtered for the same reason.
3. No database-level enforcement exists inside the immutable native SQL
   functions.
4. `membership.remove` of an already mismatched member is denied (fail-closed),
   although removing such members is arguably the right remediation; decide
   whether to allow removal specifically.
5. No optional "space" selector in the UI.
6. Under-16 accounts, if they exist, rely on the mobile app writing a
   non-`teen`/`adult` label (or NULL); the console cannot compute age from data
   it does not have.
