**Author:** Grok.

# Six admin enhancements — bounded integration review

**Review date:** 26 October 2026.
**Scope:** Read-only source integration review of the approved six enhancements in `/home/ubuntu/circladmin`. I inspected the plan/TODO, enhancement contracts, routes, feature services, mounts, shared contracts, prepared `0004` migration, focused tests, and disposable-rehearsal source. I did **not** run production SQL, install packages, alter provider accounts/customer rows, restart a service, change Git/package state, or rerun the full suite. Line references are to the working tree reviewed during this pass.

## Confirmed actionable integration issues

### High — H-01: a base64 “opaque” session cursor exposes the raw operator UUID

**Evidence**

- `server/admin/session-controls.ts:66-81` decodes a cursor by base64url-decoding it directly to `operatorId`, and encodes the raw UUID with `Buffer.from(operatorId).toString("base64url")`.
- `server/admin/session-controls.ts:161-167` returns that value as `team.nextCursor`.
- The shared contract explicitly says the cursor is opaque and the team posture does not return operator IDs: `shared/enhancements/sessions.ts:7-8,25-40`.
- The focused test only checks that the JSON text does not contain the UUID literal (`server/admin/session-controls.test.ts:294-319`); it does not decode the cursor.

Base64url is reversible, so a caller receiving a next cursor can recover the last operator’s UUID. That violates the stated no-operator-ID/no-raw-identity boundary even though the regular response fields are redacted.

**Minimal patch**

Replace `encodeCursor`/`decodeCursor` with an authenticated-encryption cursor tied to the current durable session, or a server-stored random continuation token. A signed payload alone is insufficient because it still reveals the UUID. For a stateless implementation, derive a server-only key from the durable session fingerprint plus a fixed server secret, encrypt the UUID with AES-GCM and a fresh IV, and reject a bad tag or a cursor from another session. Keep the `team` query requirement and the 128-character bound.

Add a focused regression that decodes the returned base64url bytes and proves they do not contain the known UUID, plus tamper and cross-session rejection cases.

### High — H-02: revoked/lost handoff assignees remain as hidden claims and permanently block a case

**Evidence**

- `server/admin/review-handoffs.ts:193-210` cleanup deletes only a case that is gone, moved, or no longer `open`; it does not remove a claim whose assignee was revoked or lost exact-circle owner/moderator membership.
- `server/admin/review-handoffs.ts:261-266` deliberately masks the assignee name when the operator is no longer active or their current membership is no longer owner/moderator.
- The UI consequently treats the same row as unclaimed and offers a claim button: `client/src/admin/ReviewHandoffsPanel.tsx:262-280`.
- The mutation still finds the retained handoff row and returns `409`: `server/admin/review-handoffs.ts:357-373`.

Thus, after an operator revoke or membership loss, a still-open case presents as **Unclaimed** to an eligible reviewer but cannot be claimed. The stale assignee name is hidden, which is good for privacy, but the advisory workset is deadlocked until the source case closes or is deleted.

**Minimal patch**

Extend `cleanupClosedHandoffs` to delete a handoff if either the source case is no longer the exact open case **or** its assignee no longer has both:

1. active `circles_admin.operators` status; and
2. a source user linked by the assignee’s `open_id` with an exact-circle `owner`/`moderator` membership.

The cleanup already runs before every list and mutation, so this retains advisory-only behavior and does not add an assignment override. Add an actual PostgreSQL rehearsal: claim as moderator A, revoke A or delete A’s membership, then prove moderator B sees no stale name and can claim the same open case. Keep the existing foreign/self/closed and race checks.

### Medium — M-01: a saved-view load reports success before its live API revalidation completes, and cannot surface a rejected revalidation to the panel

**Evidence**

- `client/src/pages/admin/DataWorkspace.tsx:1147-1155` implements `loadSavedView` as a synchronous state setter and returns `void`.
- `client/src/admin/SavedViewsPanel.tsx:227-256` awaits that callback and immediately publishes “Loaded … Pagination was reset by the data workspace.”
- The actual request is deferred into an effect and explicitly detached with `void requestPage(request)`: `client/src/pages/admin/DataWorkspace.tsx:1116-1136`.
- `client/src/admin/useData.ts:203-244` catches request failures into workspace state and does not reject them to the saved-view callback.

A local preference may therefore show a successful load while the authoritative `/api/admin/data` request later fails (for example after permission/scope/readiness change). The workspace eventually displays its generic page error, but the saved-view panel clears pending state and displays a contradictory success. This does not bypass server authorization, but it fails the required on-load revalidation/error integration.

**Minimal patch**

Keep the existing state-first reset ordering, because the typed-context effect intentionally aborts the preceding page request. Make `loadSavedView` return a promise that resolves only after the post-reset effect calls the normal `requestPage` and receives a successful response. Reject it on non-abort API failure. A small pending descriptor containing `{ view, identity, resolve, reject }` is sufficient; the effect can start the request only after the state reset and settle that descriptor. Preserve the existing identity/sequence checks so a mode/role/account change cancels or rejects the old descriptor without showing a stale notice.

Add an integrated DataWorkspace + SavedViewsPanel test for a server `403`/readiness error and for an identity change while the page request is pending. It should show no “Loaded” success in either case and no stale rows.

### Medium — M-02: prepared handoff readiness is still an exists-only check, so malformed storage/helper drift is reported ready

**Evidence**

- `server/admin/review-handoffs.ts:118-134` treats any ordinary relation named `circles_admin.review_handoffs` as ready.
- `drizzle/migrations/0004_admin_review_handoffs.sql:8-19` uses `CREATE TABLE IF NOT EXISTS`; an already-existing wrong-shape relation is not brought to the required primary-key/FK/column contract.
- The new privacy-preserving helper is required by both list and update paths (`server/admin/review-handoffs.ts:283,329`), but the current readiness probe does not check that its exact signature, definer posture, or runtime-only EXECUTE policy exists.

A drifted or partial prepared installation can therefore pass readiness, then either fail later with an opaque database error or operate without the expected retention/cascade guarantees. This is limited to the new prepared handoff feature; it is not a request to widen the earlier P1 audit scope.

**Minimal patch**

Make `checkReviewHandoffStorage` return true only for the prepared, catalog-verified contract. Keep it catalog-only and bounded. At minimum verify:

- relation kind, required columns/types/not-null constraints, primary key on `case_id`, and the three expected cascading FKs;
- RLS enabled and forced, runtime `SELECT/INSERT/DELETE` with no `UPDATE`, and no executor/API-role table authority;
- exactly `circles_admin.review_case_allowed(uuid,text,text,integer,integer)`, returning boolean, `SECURITY DEFINER`, owner `postgres`, fixed `search_path=pg_catalog`, runtime EXECUTE, and no PUBLIC/anon/authenticated/service_role/native-executor EXECUTE.

Return the existing fail-closed `503` when any condition is absent. Add negative catalog-mock and disposable-PostgreSQL cases for a table-only installation, missing helper, wrong owner/search path, leaked EXECUTE, and a structurally incomplete pre-existing relation. The helper itself is appropriately narrow: `0004_admin_review_handoffs.sql:54-83` keeps `subjectUserId` inside a fixed boolean predicate, and the service no longer projects that column.

## Acceptance evidence confirmed in source

- **Actual route registration and controls:** the audit export, self/session posture, and review-handoff routes are registered with the existing authenticated route assembly; writes use the existing origin/custom-header/JSON gate and no-store responses (`server/admin/routes.ts:95-115,234-310`). Schema/readiness responses are decorated before serialization (`server/admin/routes.ts:189-200,389-401`).
- **Audit export correctness boundary:** export rechecks a current durable actor in the same serializable transaction, uses a `(created_at,id)` seek, fixed chunk/cap logic, and appends the immutable result before commit (`server/admin/audit-export.ts:271-362`). The current cursor key retains PostgreSQL microseconds through `to_char(...US...)` rather than deriving its seek timestamp from JavaScript `Date` (`server/admin/audit-export.ts:292-341`), and the disposable rehearsal uses 235 one-microsecond rows (`scripts/rehearse-admin-enhancements.ts:90-130`).
- **Session revoke boundary:** only sibling active durable sessions for the fresh current operator are updated, with the audit insert in the same transaction (`server/admin/session-controls.ts:208-247`); no provider binding is mutated by that SQL.
- **Review-handoff privacy/authority:** the new prepared helper exposes only an eligibility boolean and is postgres-owned with runtime-only EXECUTE, not a sealed-native-executor function (`drizzle/migrations/0004_admin_review_handoffs.sql:54-83`). The service’s list/update query now invokes that boolean instead of selecting `moderationCases.subjectUserId` (`server/admin/review-handoffs.ts:258-293,327-355`). Claims remain advisory, exact-circle, open-case, self-only, and advisory-locked (`server/admin/review-handoffs.ts:305-446`).
- **Saved view data boundary:** the local preference contract has only id/name/table/query/scope/limit and keys by mode/operator/role (`shared/enhancements/saved-views.ts:2-172`; `client/src/admin/saved-views.ts`); the panel is mounted in the source workspace, not backed by a saved-rows endpoint (`client/src/pages/admin/DataWorkspace.tsx:1307-1326`).
- **Typed schema drift safe output:** raw source issue strings are removed by `decorateSourceParity` and diagnostics are bounded/typed (`server/admin/schema-drift.ts:558-580`; `shared/enhancements/schema-drift.ts:92-105`). The Data & schema route and panel are both mounted (`server/admin/routes.ts:189-200`; `client/src/pages/admin/DataWorkspace.tsx:1307`).
- **Accessibility mount evidence:** compact navigation, focus return/escape/trapping, and the skip target are mounted in `App` (`client/src/App.tsx:276-388,458,817-829`); both dashboard charts mount semantic table disclosures (`client/src/pages/admin/Dashboard.tsx:327-343,441-455`).
- **Stale-result fixes visible in the current working tree:** the audit export panel now tracks identity, mounted state, an operation sequence, and an abort controller (`client/src/admin/AuditExportPanel.tsx:113-148`); session controls now use corresponding identity/read/abort guards (`client/src/admin/SessionControls.tsx:68-104`). These are the correct seams for preventing stale private display/download behavior after mode/account/role changes. Their final focused DOM tests remain the parent’s validation responsibility.

## Residual gates and deliberately out-of-scope items

- `0004_admin_review_handoffs.sql`, including `review_case_allowed`, is prepared migration source only. This review does not certify live installation, live grants, a real provider account, actual Supabase/MFA session, or real native source authority.
- The reported disposable PostgreSQL drills are useful source-fixture evidence only. Real-provider/device/browser and production-account verification remain open, as do final parent-owned combined TypeScript, all-test, formatter, build, and isolated migration/drill validation.
- The browser accessibility coverage is a jsdom/stubbed DOM seam, not assistive-technology/device certification.
- Existing unrelated P1 audit findings were not expanded or reclassified in this review. No new native executor function, executor permission, production SQL, package change, account, or service restart is recommended here.
