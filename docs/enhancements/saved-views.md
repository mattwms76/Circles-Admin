**Author:** Grok.

# Saved views integration

## Current integration status

The current `DataWorkspace` mounts `SavedViewsPanel` with the current mode, operator, and role identity, and uses the race-safe live-load correction described below. The original parent-mounting sketch remains as historical implementation evidence; it is not an outstanding source-work instruction.

## Scope and privacy boundary

Saved views are **browser-local preferences**, explicitly labeled as such in the panel. They are isolated by `mode + operatorId + role` in the local-storage key. The JSON value stores only this exact shape:

```ts
{
  id: string;
  name: string;
  table: MobileTable;
  q: string;
  scope: string;
  limit: number;
}
```

It does not store rows, notes, source responses, user identities, tokens, fingerprints, provider subjects, IPs, or request metadata. Unknown stored object properties are stripped before panel state is used or any value is re-written. The operator ID is used only in the local-storage namespace key needed for account isolation; it is not part of the stored JSON value and is never returned to the UI as data.

The browser-local preference does not grant data or resource access. In particular, a saved numeric scope is never interpreted as an authorization claim.

## Exports

`shared/enhancements/saved-views.ts` exports:

- `SAVED_VIEW_LIMITS`: maximum 10 views; name 60 code points; query 128 code points; scope empty or at most 10 ASCII digits; integer limit 1–50.
- `SavedViewIdentity`: `{ mode: "demo" | "live"; operatorId: string; role: AdminRole }`.
- `SavedView` and `SavedViewDraft`: the bounded allowed preference fields.
- `SavedViewValidation`: safe contract-validation result.
- `validateSavedView(value)` and `createSavedView(id, draft)`: generated-schema, bounds, and shape validation that rebuilds only allowed fields.
- `canLoadSavedView(view, role, policies?, accessibleTables?)`: fail-closed UI availability check. It always applies the shared `TABLE_POLICIES` role policy and can only be narrowed by a current policy snapshot or supplied accessible-table list.

`client/src/admin/saved-views.ts` exports browser-only preference storage helpers:

- `SavedViewsRead` and `SavedViewsWrite`: safe local-storage result contracts.
- `createSavedViewId()`: local opaque identifier creation.
- `savedViewsStorageKey(identity)`: versioned mode/operator/role scoped browser key.
- `readSavedViews(identity, storage?)` and `writeSavedViews(identity, views, storage?)`: guarded local-storage read/write helpers with malformed, quota, and unavailable-storage errors. Values are rebuilt through the shared contract, so unknown fields cannot survive a read/write cycle.

`client/src/admin/SavedViewsPanel.tsx` exports `SavedViewsPanel` (default) and `SavedViewsPanelProps`:

```ts
interface SavedViewsPanelProps {
  identity: SavedViewIdentity;
  current: Omit<SavedViewDraft, "name">;
  policies?: Readonly<Partial<Record<MobileTable, TablePolicy>>>;
  accessibleTables?: readonly MobileTable[];
  onLoad: (view: SavedView) => void | Promise<void>;
}
```

The panel clears rendered views, drafts, rename state, notices, and pending state immediately when the identity key changes. It ignores a previous identity's late `onLoad` completion. A `storage` event refreshes only the currently scoped key (or a browser-wide clear event); other operators/modes/roles do not refresh the active list.

## Historical parent mounting handoff (integrated in current source)

The parent-owned `client/src/pages/admin/DataWorkspace.tsx` should mount the panel in the source-explorer area after it owns the selected table/query/scope/limit state:

```tsx
<SavedViewsPanel
  identity={{
    mode: data.connection.mode,
    operatorId: data.actor.id,
    role: data.actor.role,
  }}
  current={{
    table: selectedTable,
    q: effectiveQuery,
    scope: scope.trim(),
    limit: Math.min(50, Math.max(1, limit)),
  }}
  policies={schema.policies}
  onLoad={async view => {
    setSelectedTable(view.table);
    setQuery(view.q);
    setScope(view.scope);
    setLimit(view.limit);
    setRequestedPageKey(null);
    clearPage();

    // Reset pagination to zero and use the existing data hook. It calls
    // adminDataFetch with same-origin cookie credentials. The server remains
    // responsible for all current role and exact-resource/scope checks.
    await requestPage({
      table: view.table,
      q: view.q,
      scope: view.scope,
      limit: view.limit,
      offset: 0,
    });
  }}
/>
```

The mount callback must not skip `requestPage` in favor of locally stored rows and must not infer source authority from `view.scope`. `useDataWorkspace.requestPage` is already the parent API seam: it uses `adminDataFetch`, which sends same-origin cookies and established authentication headers. The existing `GET /api/admin/data` endpoint has no JSON body; any future JSON mutation endpoint must continue to use `adminDataFetch` with the established JSON/custom request headers and server CSRF controls.

The existing `/api/admin/data` flow parses the bounded query, checks the generated table policy and fresh server-side actor authority, and performs exact resource checks for scoped tables. It is the authoritative rejection point if a role, session, provider/session binding, source readiness, or saved scope is no longer valid. No saved-view endpoint, SQL, migration, or `enhancement-auth` transaction is needed because these preferences never leave the browser.

## Requests and responses

There is no new saved-views HTTP endpoint and no saved-view request/response payload. The local read/write payload is the six-field `SavedView` JSON shape above.

Loading delegates to the already-owned request seam:

```http
GET /api/admin/data?table=<generated-table>&q=<0..128-codepoint-query>&offset=0&limit=<1..50>&scope=<empty-or-current-scope>
```

The parent receives the existing `DataPage` response or `AdminDataError`; `onLoad` should propagate a rejection so the panel can show the safe server error. The component returns no rows or hidden storage data.

## Focused test evidence

Targeted command run after implementation:

```sh
pnpm exec vitest run server/admin/saved-views.test.ts server/admin/saved-views-ui.test.ts
```

Result: **2 files passed, 12 tests passed**.

- `server/admin/saved-views.test.ts` covers persistence save/load/rename/delete; code-point/table/scope/limit bounds; the 10-view maximum; stripping rows/notes/tokens/identity-like unknown fields; mode/operator/role isolation; downgrade/policy narrowing; and malformed storage sanitization.
- `server/admin/saved-views-ui.test.ts` runs under `// @vitest-environment jsdom` and covers save/load callback behavior, rename/delete, the visible quota error, scoped storage-event refresh, account isolation, role-downgrade unavailability, malformed-storage alerts, immediate identity clearing, and ignored stale completion.

## Historical handoff limitations (superseded by current integration)

The original unit intentionally did not modify parent-owned `DataWorkspace.tsx`, `useData.ts`, `routes.ts`, styling, migration, or server route assembly. Current source subsequently integrated the documented callback seam. The focused tests remain source/DOM evidence only: they do not prove a live Supabase/MFA browser session, production source authorization, production local-storage quota behavior, or a production server request. Demo remains metadata-only and never claims saved preferences prove live source access.

## Parent integration and verified live-load correction

The source workspace now mounts SavedViewsPanel keyed by the current operator UUID, mode and role. Its pending callback waits until the table/query/scope/limit reset is committed, then awaits the ordinary authenticated source-page request with opt-in error propagation. Only a current successful response resolves the callback; server 403/readiness failures, changed contexts and replaced requests reject without a misleading loaded notice or stale rows. Default browse/native callers retain their established non-throwing behavior.

Four integrated jsdom tests use the real DataWorkspace → SavedViewsPanel → useDataWorkspace → adminDataFetch path and an explicit no-network fetch stub. They verify deferred success, a denied server response, pending account/role/mode changes and metadata-only demo restoration. Demo restores preferences but explicitly states that no live API request/rows were loaded; it does not fabricate source success. This supersedes the early synchronous onLoad example above.
