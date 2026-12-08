**Author:** Grok.

# Session controls and team security posture

## Scope and status

This enhancement provides a **self-only** durable-session control and an optional owner/admin aggregate team posture. It does not install SQL, modify Supabase, provision an operator, prove a real Circles Admin or Supabase MFA browser session, revoke a provider account, or inspect a browser/device/IP/provider subject.

The source implementation is ready for the parent-owned route, workspace, styling, migration-integration, rehearsal, final check, and save steps. Until the prepared runtime grants and parent seams are integrated and rehearsed in an isolated database, it is not evidence of a live deployment.

## Shared contract

`shared/enhancements/sessions.ts` exports:

- `SESSION_TEAM_PAGE_LIMIT` — fixed response limit of `100` team operators.
- `SessionPostureInput` — `{ team: boolean; cursor: string | null }`.
- `SessionSelfPosture` — `{ currentSessionExpiresAt, otherActiveSessionCount, currentSessionPreserved: true }`.
- `SessionTeamOperatorPosture` — `{ operatorName, role, activeSessionCount, nextSessionExpiryAt }`; no operator ID or session identity is returned.
- `SessionTeamPosture` — bounded `operators` and optional opaque `nextCursor`.
- `SessionPosture` — `{ self, team? }`.
- `RevokeOtherSessionsResult` — `{ revokedSessionCount, currentSessionPreserved: true }`.
- `normalizeSessionPostureInput(value)` — parses only `team` (`1`/`true` or `0`/`false`) and a <=128-character opaque base64url `cursor`; unsupported keys and malformed values return `null`.
- `isEmptySessionRevocationRequest(value)` — true only for `{}`. It deliberately rejects `operatorId`, `target`, session IDs, and any other caller-supplied target.

The API DTOs never contain tokens, durable fingerprints, operator IDs, provider subject/session values, browser/device metadata, or IP addresses.

## Server exports and authority

`server/admin/session-controls.ts` exports:

```ts
loadSessionPosture(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  input?: unknown
): Promise<SessionPosture>

revokeOtherSessions(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<RevokeOtherSessionsResult>
```

Both functions receive a trusted `AdminIdentity` created by the existing SDK authentication path; no operator identity is accepted from API input. Each starts `enhancementTransaction`, then calls `requireEnhancementActor` against the current durable operator/session relationship. This makes a stale cached UI role irrelevant. Existing RLS visibility is relied upon to hide provider-invalid durable sessions.

`loadSessionPosture` provides self posture to all four current admin roles. With `team: true`, only a freshly-authorized `owner` or `admin` gets team aggregates. The SQL uses an operator-ID ordering cursor internally but returns only opaque cursor text. Results include at most 100 active, already-provisioned operators per response and use a look-ahead row to determine whether `nextCursor` exists.

The feature reads only the permitted durable-session fields `fingerprint`, `operator_id`, `expires_at`, and `revoked_at`; it never performs a runtime `created_at` select. It does not read `supabase_sessions` or provider/session/link tables.

`revokeOtherSessions` is serializable. It locks and rechecks the actor’s own operator and **current** durable session via `requireEnhancementActor(..., true)`, then updates only rows satisfying:

```sql
operator_id = current operator
AND fingerprint <> current fingerprint
AND revoked_at IS NULL
AND expires_at > now()
```

The current durable session is therefore retained. The operation does not alter sibling provider bindings. It appends an immutable `session.revoke-others` audit outcome containing only the count and current-session-preserved fact. Audit insertion is in the same transaction, so any audit failure rolls back the revocations.

## Parent route seam

Parent-owned `server/admin/routes.ts` should mount these routes after `actorFor(req)` and `getAdminPool()` exactly as existing authenticated admin routes do. Both responses must use `noStore` and the existing `errorResponse` path.

### `GET /api/admin/sessions`

- Authenticates through `actorFor(req)` and passes that SDK `AdminIdentity` directly to `loadSessionPosture(pool, actor, req.query)`.
- Optional query: `?team=1` and a server-issued `cursor`. No other keys are accepted by the service.
- Returns HTTP 200 with `SessionPosture`.
- Returns 400 for malformed query, 401 for failed request authentication, 403 for current role/session/provider-RLS authority loss or unpermitted team aggregate, and the established unavailable response for database failures.

### `POST /api/admin/sessions/revoke-others`

- Must use the existing `actionRequestIsSafe` CSRF gate: exact allowed Origin, `application/json`, and `x-circles-admin: 1`.
- Before calling the service, require `isEmptySessionRevocationRequest(req.body)`. A non-empty body is a 400 request error. In particular, no `operatorId`, target session, `callerId`, fingerprint, or request ID is accepted.
- Authenticates through `actorFor(req)`, passes the SDK actor and pool to `revokeOtherSessions(pool, actor)`, and returns HTTP 200 with `RevokeOtherSessionsResult`.
- The client sends `{}`; it cannot choose another operator or session. The service supplies its own server-generated audit request ID.

Parent should add these paths to the existing `OPTIONS` list and retain the current custom-header CORS list. No route should expose the opaque cursor’s decoded value or log request identity/session data.

## Client component and mounting seams

`client/src/admin/SessionControls.tsx` exports both named and default `SessionControls`.

```tsx
<SessionControls data={data} />
<SessionControls data={data} team />
```

Props:

```ts
interface SessionControlsProps {
  data: Pick<AdminSnapshot, "actor" | "connection">;
  team?: boolean;
}
```

Use `<SessionControls data={data} />` inside the parent-owned connection/account dialog when the current workspace is live; it shows only self posture and the explicit confirmation flow. Use `<SessionControls data={data} team />` in the parent-owned Team aggregate area. When the cached snapshot is not owner/admin, the component requests self posture only and states that team posture is currently restricted; the API remains the authoritative check.

The component imports `adminDataFetch` from `useData.ts`, so requests are same-origin with credentials and preserve established auth headers. The POST includes `Content-Type: application/json`, `x-circles-admin: 1`, and literal body `{}`. It deliberately has no demo mutation path: demo shows a visible synthetic/not-live-proof message and performs no fetch or provider revoke.

The component reuses the existing porcelain/coral console classes (`panel`, `operations-page`, `panel-head`, `detail-grid`, `data-table`, `btn`, `badge`, `page-note`, and `drawer`) rather than adding styling or assets. Parent-owned `index.css` can add layout polish only if needed; no new style is required for correctness.

## Focused test evidence

Run on 2026-10-26, without a service restart, package installation, Supabase network/account access, SQL execution, build, or full suite:

```sh
pnpm vitest run server/admin/session-controls.test.ts server/admin/session-controls-ui.test.ts
```

Result: **2 test files passed; 9 tests passed.**

`server/admin/session-controls.test.ts` proves:

1. all roles receive a redacted self summary;
2. a current-role downgrade denies team posture;
3. team output is capped at 100 with an opaque stable cursor;
4. a revoked current durable session blocks mutation;
5. source user ID is not used as the target — the mapped operator ID is used;
6. only other active same-operator sessions are revoked while current/expired/revoked/foreign rows are retained;
7. sibling provider-binding fixture data is untouched;
8. the immutable audit outcome contains only the count;
9. an audit insert failure rolls the update back atomically; and
10. no caller-supplied target is accepted by the contract.

The SQL assertions also verify no `created_at` runtime selection and no `supabase_sessions` access. `server/admin/session-controls-ui.test.ts` is a jsdom/Testing Library interaction test covering bounded team rendering, accessible explicit confirmation, same-origin POST headers/body, current-session-preserved feedback, and explicit inert demo behavior.

## Remaining integration gaps

- The parent must add the two route declarations and their focused HTTP route tests.
- The parent must mount the component in the connection dialog and Team aggregate seam; this unit intentionally did not edit `App.tsx` or `Operations.tsx`.
- The parent-owned prepared/rehearsal migration integration must confirm the runtime role has the necessary **column-level** `SELECT (fingerprint, operator_id, app_id, expires_at, revoked_at)` and `UPDATE (revoked_at)` authority on `circles_admin.sessions`, plus existing `INSERT` authority on immutable audit. It must not broaden provider/private-table access or permit runtime `created_at` selects.
- An isolated PostgreSQL rehearsal still needs to demonstrate RLS-hidden provider-invalid rows, current session retention, provider-binding preservation, role/session revocation denial, and audit rollback under the exact integrated grants.
- No production SQL, live Supabase/MFA verification, account provisioning, browser/device proof, service restart, commit/push, or publication was performed.

## Parent integration and review corrections

Both protected endpoints are mounted with current signed authentication, JSON/exact-origin/custom-header CSRF for revocation, and no-store responses. Self controls are mounted in the connection dialog, and aggregate posture is mounted in Team. Neither accepts a caller-selected target.

The original reversible cursor has been replaced with versioned AES-256-GCM (87 base64url characters) keyed by HKDF from the existing server-only `CIRCLES_ADMIN_SESSION_SECRET`, current operator and durable session. It never puts a plaintext UUID in the returned cursor and rejects modified/cross-session/cross-operator continuation. Missing or short signing configuration fails closed for continuation; no new production secret is requested. The earlier base64-UUID description is superseded by this correction.

The UI hides stale identity results, aborts superseded reads, suppresses old-account mutation completion, clears confirmation drafts, offers bounded next-page navigation without accumulation, and uses unique accessible heading IDs. The actual PostgreSQL fixture verifies encrypted continuation over more than 100 synthetic provisioned operators, audit-failure rollback, current-session preservation, immutable provider-binding retention and denial after provider-link revocation. This remains disposable local proof, not real MFA/provider/account verification.
