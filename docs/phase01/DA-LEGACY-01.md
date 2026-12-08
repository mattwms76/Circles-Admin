**Author:** Grok.

# DA-LEGACY-01 — live desired-state retirement

## Status

Implemented as a source-only Phase 1 change. No service was started or restarted, no migration was modified, and no live database, Supabase/provider, account, or production validation was performed.

## Changed paths

- `server/admin/retired-actions.ts` — new I/O-free classifier and fixed messages for live-retired admin action types.
- `server/admin/retired-actions.test.ts` — new raw-type classifier coverage.
- `server/admin/service.ts` — rejects retired live action types with `AdminServiceError(410)` before `pool.connect()`; removes unreachable legacy target lookups and `circles_admin.entity_state` overlay writes.
- `server/admin/service.test.ts` — replaces obsolete desired-state success/protection cases with exact pre-connect/no-audit/no-overlay checks.
- `docs/phase01/DA-LEGACY-01.md` — this report.

The shared `AdminAction` union and client demo reducer were not changed. In particular, the retained demo-only union members remain available to the client demo workspace. Supported `settings.update`, `operator.save`, `operator.revoke`, and `report.resolve` service paths remain unchanged; named native operations, including `stream.forceEnd`, remain on their separate native endpoint/service contract.

## Resulting live behavior

`RETIRED_LIVE_ADMIN_ACTION_TYPES` contains the complete current live-retired legacy set:

- `user.status`
- `user.verify`
- `circle.status`
- `post.status`
- `stream.end` (preserved and moved into the common classifier)

`executeAdminAction(pool, actor, action, requestId, enforcementReady)` invokes the classifier as its first action. For any listed type it throws `new AdminServiceError(410, fixedMessage)` before `pool.connect()`, independent of `enforcementReady`. Consequently, the direct service path cannot begin a transaction, perform a live actor/target lookup, lock a target, write `circles_admin.audit`, write `circles_admin.entity_state`, or release a database client for these retired types.

The generic service no longer contains an `entity_state` insert path. Future source-affecting features need a separately reviewed, named native operation with its exact current source authorization and lock contract.

## Parent route integration required

`server/admin/routes.ts` remains parent-owned and must call the exported pure helper after `actionRequestIsSafe(req, res)` succeeds and **inside the existing `try` block before `actorFor(req)`, `parseActionRequest`, and `getAdminPool()`**.

Import this interface:

```ts
import {
  isRetiredLiveAdminActionType,
  retiredLiveAdminActionMessage,
} from "./retired-actions";
```

The helper accepts a raw `unknown` action **type**, performs no I/O, and returns a type predicate. Preserve `parseActionRequest`'s existing support for either a top-level action or an `{ action, requestId }` envelope when extracting that raw type. A safe local extraction and preflight sequence is:

```ts
function rawActionType(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return undefined;
  const root = body as Record<string, unknown>;
  const action = root.action === undefined ? root : root.action;
  if (!action || typeof action !== "object" || Array.isArray(action))
    return undefined;
  return (action as Record<string, unknown>).type;
}

// Directly after actionRequestIsSafe() and at the start of the existing try:
const actionType = rawActionType(req.body);
if (isRetiredLiveAdminActionType(actionType)) {
  throw new AdminServiceError(410, retiredLiveAdminActionMessage(actionType));
}
const actor = await actorFor(req);
```

The existing `errorResponse(noStore(res), error)` then provides the no-store `410` response. This ordering means a valid safe request containing either a top-level or envelope-form retired type returns `410` without authentication lookup, pool selection, audit write, or entity-state write. A malformed/non-string/unknown type remains for the existing parser to reject as `400`; a malformed request that explicitly names a retired type is intentionally retired at this raw preflight before field validation.

## Parent-owned affected fixtures

- `server/admin/routes.test.ts`, the safe-header `acceptedGate` fixture at the current `stream.end` action: after route integration, change the expected status from `401` to `410`. Add safe-header top-level and `{ action: ... }` fixtures for `user.status`, `user.verify`, `circle.status`, and `post.status`; test both malformed raw type input (existing parser remains `400`) and a malformed retired action body (preflight is `410`). Use a stubbed `actorFor`/pool seam if parent route assembly exposes one to prove neither is selected.
- `scripts/rehearse-admin.ts`, current check `legacy stream ending is rejected without audit or overlay state`: retain the current `stream.end` fixture and add the four user/circle/post fixtures with `enforcementReady` explicitly `true`. For each, assert rejection status `410`, unchanged `circles_admin.audit` count, no corresponding `circles_admin.entity_state` row, and unchanged source row. This script is parent-owned and was not run here because it requires the disposable PostgreSQL rehearsal assembly.
- `server/admin/validation.test.ts` retains parser/demo-contract coverage. It need not drop the retained union fixtures; the parent route preflight, not this task, controls whether valid safe HTTP reaches parser/actor selection.

## Focused verification

All commands ran with named database/provider/account credentials stripped and did not start an application service.

1. `env -u DATABASE_URL -u CIRCLES_ADMIN_DATABASE_URL -u CIRCLES_ADMIN_API_KEY -u CIRCLES_ADMIN_API_URL -u CIRCLES_ADMIN_SESSION_SECRET -u CIRCLES_ADMIN_OAUTH_API_URL -u CIRCLES_ADMIN_APP_ID -u OWNER_OPEN_ID pnpm exec prettier --write server/admin/retired-actions.ts server/admin/retired-actions.test.ts server/admin/service.ts server/admin/service.test.ts`
   - Result: completed; all four owned TypeScript files already conformed after formatting.
2. `env -u DATABASE_URL -u CIRCLES_ADMIN_DATABASE_URL -u CIRCLES_ADMIN_API_KEY -u CIRCLES_ADMIN_API_URL -u CIRCLES_ADMIN_SESSION_SECRET -u CIRCLES_ADMIN_OAUTH_API_URL -u CIRCLES_ADMIN_APP_ID -u OWNER_OPEN_ID pnpm exec vitest run server/admin/retired-actions.test.ts server/admin/service.test.ts`
   - Result: passed — 2 files, 31 tests.
   - Covers exact five retired types, malformed/non-string/raw lookalike types, supported operator/settings/report/native names, and service `410` pre-connect/no-client-query/no-audit/no-overlay behavior with enforcement `true`.
3. `env -u DATABASE_URL -u CIRCLES_ADMIN_DATABASE_URL -u CIRCLES_ADMIN_API_KEY -u CIRCLES_ADMIN_API_URL -u CIRCLES_ADMIN_SESSION_SECRET -u CIRCLES_ADMIN_OAUTH_API_URL -u CIRCLES_ADMIN_APP_ID -u OWNER_OPEN_ID pnpm check`
   - Result: passed (`tsc --noEmit`).
4. `pnpm exec prettier --check server/admin/retired-actions.ts server/admin/retired-actions.test.ts server/admin/service.ts server/admin/service.test.ts`
   - Result: passed for all four owned TypeScript files.

## Limitations and remaining integration

- The router was deliberately not edited; until parent inserts the documented raw preflight, an unauthenticated request is still authenticated before the direct service guard can reject it. The direct `executeAdminAction` boundary is already independently safe before database connection.
- No HTTP route test for pre-auth `410` and no disposable PostgreSQL rehearsal was run by this unit; both require the parent-owned assembly/fixture updates above.
- No assertion is made about configured deployment behavior, mobile enforcement, provider binding, production database state, or live account authorization.
