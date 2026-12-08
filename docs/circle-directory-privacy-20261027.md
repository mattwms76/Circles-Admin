**Author:** Grok.

# CIR-PRIV-001 — exact-circle metadata privacy

## Accepted source boundary

The standalone admin policy is **public-circle directory; private metadata needs exact-circle authority** (`shared/parity-policy.ts`). Ordinary app private-circle teaser discoverability remains a separate approved app behavior. This repair does not broaden the admin matrix, change ordinary app code or expose a new global circle directory to console operators.

The previous circles branch in `server/admin/parity-service.ts` admitted private rows and search/count totals when either an exact scope was selected **or** the current source user was a platform administrator. This contradicted the agreed unscoped admin-directory projection.

## Correction

`allowPrivateCircle` now depends **only on a selected exact circle**. Both row and count queries continue using the identical `($2::boolean OR c.privacy = 'public')` predicate. Unscoped reads bind `[null, false]` for every operator/source-platform role, including owner/admin with source platform authority. Searching a private-only name produces no rows and total zero.

A selected circle still enters the existing `withScopedReadAuthority` transaction using `circle` / `content`, rechecks current app-bound session/provider/resource authority while holding the parent lock, and never performs a final row/count projection after a helper denial. The approved exact-content helper semantics, including its pre-existing platform/content allowance, are unchanged; this is not a new membership-only SQL rule.

The Home projection remains a separate check: a non-analyst operator must have current source `owner` or `moderator` membership. Ordinary member metadata access does not expose rules/welcome/pin fields. The approved unscoped private-post/platform exception and stream policies are unchanged.

## Executed verification

| Check                                       | Result                                                                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Focused `parity-service.test.ts`            | **22 passed**, including seven new role/directory/count/scope/exception regressions                                                    |
| Complete admin unit/HTTP/DOM suite          | **339 passed / 45 files**                                                                                                              |
| TypeScript                                  | Passed                                                                                                                                 |
| Production build                            | Passed                                                                                                                                 |
| Affected-source formatting and patch checks | Passed                                                                                                                                 |
| Disposable local PostgreSQL rehearsal       | **64 executed PASS assertions**, including **17 native source-parity checks**                                                          |
| New actual PostgreSQL assertion             | `CIR-PRIV-001 global directory/count denies private metadata even for platform admin; exact authorized circle remains readable` passed |
| Independent read-only integration review    | No concrete issues; confirmed exact helper, shared row/count predicate, Home gate and preserved post exception                         |

The actual PostgreSQL fixture verifies: platform-admin global directory contains only public circles; total equals public count; private-name search is empty with zero total; authorized selected private circle returns exactly that circle; unapproved moderator and missing selected circles fail with 403; approved global private-post lookup remains readable. Tests use explicit synthetic actors and current local database sessions, not a production account/browser authentication flow.

The first added fixture attempt used an oversized `limit=100` and correctly failed input validation. The test was corrected to the existing allowed `limit=25`; no API page limits were widened. The final local rehearsal exited zero and cleaned up its cluster.

## Unchanged approved installation and remaining gates

The installed SQL file remains byte-identical at SHA256 **`db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`**. No migration, role/RLS/grant, account/provider, credential, opt-in, deployment, restart or publication operation was performed for this repair. Only admin service source, tests, synthetic drill and documentation changed.

Current source manifest remains pinned to accepted app `8b0197e56c5457e8853559d2f23f689da270c540`. The later app candidate has not been guessed or marked accepted: re-pinning awaits its final saved SHA and actual contract check. The console still needs its dedicated credential, first owner and real-session/runtime validation before an operational full-parity claim.

Raw local verification logs: `/home/ubuntu/audits/circles-cir-priv-001-20261027/`. This receipt is source/local-fixture proof only.
