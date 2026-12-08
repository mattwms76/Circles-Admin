**Author:** Grok.

# AUD-SES-01 — six-digit audit snapshot boundary

## Scope completed

This unit repairs only the audit-export timestamp-loss path. The database transaction clock and every exported audit event time are now projected as canonical UTC text with six fractional digits. The server validates the date/calendar portion without reserializing the original six-digit string through `Date#toISOString()`. The exact value therefore reaches the response, signed continuation cursor, and unchanged exclusive `a.created_at < $3::timestamptz` predicate without rounding up or down.

Existing three-digit signed cursors remain validation-compatible so an already-issued cursor retains its original bound; all newly issued transaction-clock and row projections are six-digit canonical UTC text. Request `start` and `end` remain the existing canonical millisecond UTC contract. CSV projection/redaction, owner/admin gate, fixed chunk/cap behavior, session-fingerprint cursor signature, exclusive `(created_at,id)` continuation, and same-transaction immutable `audit.export` outcome insert are unchanged.

## Changed paths

- `server/admin/audit-export.ts`
  - Replaced the `Date#toISOString()` path for `now()` with a SQL-side `to_char(... 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` projection.
  - Added validation that checks a six-digit database string's millisecond prefix with `Date` but returns the original six-digit text.
  - Projects each audit row's `created_at_utc` in SQL and uses it for `AuditEntry.createdAt`; the separate six-digit cursor projection remains the continuation key.
- `server/admin/audit-export.test.ts`
  - Updated fixture database projections to canonical six-digit UTC text.
  - Added `.123789Z` coverage proving exact response `asOf`, exported `createdAt`, predicate `$3`, signed cursor payload, and second-page continuation predicate preservation.
- `scripts/rehearse-audit-asof.ts` (new)
  - Disposable Unix-socket PostgreSQL drill with 205 eligible rows split over `100/100/5` chunks, including `.123000Z`, `.123001Z`, and `.123788Z` in the same millisecond below `.123789Z`.
  - Verifies no omission/duplicate, excludes equal-to/post-bound `.123789Z`/`.123790Z` rows, and traces the exact bound plus seek keys over all chunks. The deterministic fixture clock is produced by an actual SQL-side PostgreSQL timestamp projection.
- `docs/phase01/AUD-SES-01.md`

The pinned audit reproduction under `/home/ubuntu/audits/.../repros/` was not altered. The focused unit regression above is its updated in-repository source pattern; the new PostgreSQL drill is the actual-row counterpart.

## Public exports and integration

No public export or route contract changed. Existing public `parseAuditExportInput` and `loadAuditExport` exports retain their signatures. Parent route assembly remains unchanged.

The parent-owned disposable fixture runner should invoke the new drill only after its isolated schema/grants bootstrap:

```bash
REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-audit-asof.ts
```

The script rejects any socket that is not the existing `/tmp/circles-admin-rehearsal.*` disposable fixture convention. It creates only generated fixture data in that local cluster and relies on cluster teardown rather than attempting to mutate immutable audit records for cleanup.

## Focused validation actually run

```bash
pnpm exec prettier --write server/admin/audit-export.ts server/admin/audit-export.test.ts scripts/rehearse-audit-asof.ts
git diff --check -- server/admin/audit-export.ts server/admin/audit-export.test.ts scripts/rehearse-audit-asof.ts
env -u DATABASE_URL -u CIRCLES_ADMIN_DATABASE_URL -u SUPABASE_URL \
  -u SUPABASE_ANON_KEY -u SUPABASE_PUBLISHABLE_KEY -u CIRCLES_ADMIN_SESSION_SECRET \
  -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY \
  pnpm exec vitest run server/admin/audit-export.test.ts
```

Additionally, a temporary out-of-repository TypeScript project containing only `scripts/rehearse-audit-asof.ts` and its import graph passed `pnpm exec tsc --project /tmp/aud-ses-01-tsconfig.json --pretty false` with the same credential variables removed.

Results: Prettier reported all three owned source files formatted; `git diff --check` passed for the assigned code paths; the focused no-emit rehearsal compile passed; and Vitest passed **6 tests in 1 file**. The added test specifically covers the `.123789Z` response/predicate/signed-continuation path. No full suite, TypeScript/build, route assembly, or service start/restart was run.

## Remaining limits

The new `scripts/rehearse-audit-asof.ts` drill was intentionally not run in this unit because the parent owns the disposable PostgreSQL fixture lifecycle and rehearsal assembly, and this unit was instructed not to start services. It is ready for the parent to run under the existing credential-stripped runtime fixture. No live database, Supabase/provider/account operation, production validation, migration modification, or deployment validation was performed or claimed.
