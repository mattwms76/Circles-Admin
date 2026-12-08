**Author:** Grok.

# Review handoffs

## Current integration status

The current source registers the protected review-handoff routes and mounts the panel only for the selected live `moderationCases` scope. The original parent-handoff prose below is retained as implementation evidence, not an outstanding source-work instruction. Prepared storage, provider/account proof, and production activation remain separate gates.

## Purpose and boundary

Review handoffs are a capped, advisory workset for **open** `circles_app."moderationCases"` in one exact selected circle. They let a currently authorized reviewer claim or release their own work item. A handoff never grants source access, source-circle membership, or authority to resolve a case. Final decisions remain the existing one-case named `moderation.resolve` operation; this feature does not call or replace it.

The feature deliberately supports **self-claim** and **self-release** only. There is no client-selected operator, bulk assignment, owner override, note, raw case content, subject identity, email, OpenID, provider identity, token, fingerprint, IP address, or source mutation endpoint.

## Exports

### Shared contract: `shared/enhancements/review-handoffs.ts`

- `REVIEW_HANDOFFS_MAX_LIMIT` — `50`.
- `ReviewHandoffAction` — `"claim" | "release"`.
- `ReviewHandoffItem` — `{ caseId, circleId, assigneeName, claimedByCurrentActor, claimedAt }`.
- `ReviewHandoffListInput` — `{ circleId: string; limit?: string | number }`.
- `ReviewHandoffListResponse` — `{ circleId, limit, hasMore, items }`.
- `ReviewHandoffUpdateInput` — `{ circleId, caseId, action }`.
- `ReviewHandoffUpdateResponse` — `{ action, item, idempotent }`.

IDs are stringified native positive `int4` values at the API boundary. List scopes require `circleId`; `limit` defaults to 50 and cannot exceed 50.

### Server service: `server/admin/review-handoffs.ts`

- `parseReviewHandoffListInput(input)` validates a query-shaped exact-circle list request.
- `parseReviewHandoffUpdateInput(input)` accepts only the exact `circleId`, `caseId`, and `action` keys. An `assigneeOperatorId` is rejected.
- `checkReviewHandoffStorage(pool)` performs a catalog-only prepared-storage probe and returns a boolean. It reads no table/source row.
- `loadReviewHandoffs(pool, actor, input)` returns the bounded open workset.
- `updateReviewHandoff(pool, actor, input)` performs only self-claim or self-release.

The two service operations use `enhancementTransaction` and `requireEnhancementActor` inside the transaction. That makes the operator name/role/OpenID come from the fresh durable admin session, not a client field or the cached `AdminIdentity` role. The existing restrictive session policy remains the provider-revocation check for Supabase-bound sessions.

On every list, claim, and release the service additionally:

1. rejects a fresh `analyst` role;
2. maps the verified current operator OpenID to `circles_app.users` in SQL;
3. requires that exact source user to have present `owner` or `moderator` membership for the requested circle; and
4. for a mutation, verifies the target source case is open and contained by that exact circle, then rejects a matching `subjectUserId`.

Console admin/platform-admin status is not a substitute for the source membership check. An assignee name is projected only if the claimed operator remains active and currently has that same native circle authority. Missing storage raises `503`; there is no in-memory live fallback.

Claims take `pg_advisory_xact_lock(caseId)` within the serializable transaction. A retained unique/race or serialization conflict is returned as `409`. A second eligible reviewer therefore cannot take an existing claim. Only the exact current claimer may release; no owner handoff override is implemented.

## Historical REST handoff (integrated in current source)

The parent-owned router should retain its existing authenticated actor, exact-origin, JSON/custom-header CSRF, no-store, and error mapping controls, then mount:

### `GET /api/admin/review-handoffs?circleId=<positive-int>&limit=<1..50>`

Call:

```ts
loadReviewHandoffs(pool, actor, req.query);
```

Successful response (`200`):

```json
{
  "circleId": "10",
  "limit": 50,
  "hasMore": false,
  "items": [
    {
      "caseId": "101",
      "circleId": "10",
      "assigneeName": "Eligible reviewer",
      "claimedByCurrentActor": false,
      "claimedAt": "2026-10-26T12:00:00.000Z"
    }
  ]
}
```

### `POST /api/admin/review-handoffs`

Retain the existing safe JSON/custom-header request guard. The panel sends:

```json
{
  "circleId": "10",
  "caseId": "101",
  "action": "claim"
}
```

or:

```json
{
  "circleId": "10",
  "caseId": "101",
  "action": "release"
}
```

Call:

```ts
updateReviewHandoff(pool, actor, req.body);
```

A claim or release returns:

```json
{
  "action": "claim",
  "idempotent": false,
  "item": {
    "caseId": "101",
    "circleId": "10",
    "assigneeName": "Current moderator",
    "claimedByCurrentActor": true,
    "claimedAt": "2026-10-26T12:00:00.000Z"
  }
}
```

Expected error classes are `400` invalid request/scope, `403` lost durable/source authority, analyst, foreign/closed case, self-review, or another operator attempting release, `404` release of no active handoff, `409` another claimer or concurrent serializable race, and `503` prepared storage absent. Route-level authentication failures remain the existing `401` path.

## Historical panel-mounting handoff (integrated in current source)

`client/src/admin/ReviewHandoffsPanel.tsx` exports `ReviewHandoffsPanel` and `ReviewHandoffsPanelProps`:

```ts
{
  data: AdminSnapshot;
  circleId: string;
  onResolved?: () => void | Promise<void>;
}
```

It uses `adminDataFetch`, so every request remains same-origin with `credentials: "include"`; mutations include `Content-Type: application/json` and `x-circles-admin: 1`. It clears data before loading whenever the connection mode, current operator, or exact circle changes. Demo is an explicit synthetic boundary and makes no request.

The parent-owned `DataWorkspace.tsx` should mount the panel only beside the selected `moderationCases` source scope, passing that required selected-circle scope as `circleId` and a callback that refreshes the existing moderation-cases page. Do not mount it for a global queue, another table, an absent scope, or demo as evidence of a live handoff. The panel intentionally offers no resolve/remove/keep/source-edit control.

## Prepared migration

`drizzle/migrations/0004_admin_review_handoffs.sql` creates private `circles_admin.review_handoffs` with native typed foreign keys:

- `case_id integer PRIMARY KEY` → `circles_app."moderationCases"(id)` `ON DELETE CASCADE`;
- `circle_id integer` → `circles_app.circles(id)` `ON DELETE CASCADE`;
- `assignee_operator_id uuid` → `circles_admin.operators(id)` `ON DELETE CASCADE`.

The service, rather than a broad trigger/function, proves case/circle containment and open status. Source case/circle/operator deletion cleans the advisory row. The table has no note/content columns.

The migration revokes schema/table authority from `PUBLIC`, `anon`, `authenticated`, and `service_role`; revokes all table authority from the sealed native executor; grants the runtime only `SELECT`, `INSERT`, and `DELETE`; and enables plus forces RLS with explicit runtime policies for just those operations. There is deliberately no runtime `UPDATE` grant or policy because reassignment is unsupported. The migration creates no role, grant for the native executor, native helper, or executor-owned function.

## Verification evidence

Focused credential-free tests were run successfully on 26 October 2026:

```text
pnpm exec vitest run server/admin/review-handoffs.test.ts server/admin/review-handoffs-ui.test.ts

Test Files  2 passed (2)
Tests       20 passed (20)
```

The service tests cover input bounds, catalog-only storage readiness, absent-storage `503`, safe bounded projection, owner/admin/moderator source-authority paths, analyst denial, revoked durable sessions, pending/lost membership denial despite console-admin status, open/foreign/self-subject claim denial, parameterized self-claim, another-claimer `409`, idempotent self-claim, claimer-only release, stale-row cleanup SQL, and race/unique-conflict conversion to `409`.

The jsdom tests cover the explicit synthetic demo state; same-origin workset load; custom-header self-claim; absence of resolve/note controls; and clearing stale worksets across a circle or account change.

`scripts/rehearse-review-handoffs.ts` is a separate synthetic PostgreSQL drill. It accepts only a `REHEARSAL_SOCKET` starting with `/tmp/circles-admin-rehearsal.`, opens exactly two bounded pools, sets statement/operation timeouts, uses generated synthetic source/operator rows, and cleans them in `finally`. After the parent applies `0004` to the disposable fixture, run:

```bash
REHEARSAL_SOCKET=/tmp/circles-admin-rehearsal.<fixture> \
  pnpm tsx scripts/rehearse-review-handoffs.ts
```

It checks RLS/role posture, owner/moderator worksets, analyst/pending/member-loss denials, foreign/self-subject denial, a real two-client race, claimer-only release, durable-session revocation, and FK cleanup after synthetic source-case deletion. It does not use a production URL or inherited database credential.

## Remaining activation gates

- `0004` remains prepared only; it has not been applied to production, and no real Supabase/MFA account or source-circle proof is claimed.
- The isolated PostgreSQL rehearsal requires the parent’s offline migration application before it can be run; it was not run here.
- The original unit’s focused evidence did not itself include the full suite, TypeScript check, production build, migration integration, or Git save; those steps are tracked independently.

## Parent integration corrections

The protected-source drill confirmed that `moderationCases.subjectUserId` must not be readable by the admin runtime. The prepared `0004` therefore includes a fixed, postgres-owned `review_case_allowed(uuid,text,text,integer,integer)` SECURITY DEFINER predicate with `search_path=pg_catalog`. Its sole result is a boolean matching the verified current operator, durable provider-allowed session, native exact-circle authority and non-self open case. EXECUTE is granted only to the admin runtime; no new native-executor function or raw source-column grant is introduced. This supersedes the earlier statement that no function is created.

Handoff readers are side-effect-free. Only an authorized claim/release cleans closed, foreign/moved, revoked-operator, analyst-downgraded or lost-circle-authority claims; this allows a fresh eligible reviewer to reclaim abandoned work without offering an assignment override. The storage readiness gate now verifies column/default/PK/cascading-FK shape, forced RLS, narrow runtime/denied-role authority and the predicate signature, owner, fixed path and callable ACL. Any incomplete or drifted installation fails closed. Production installation remains unapproved.
