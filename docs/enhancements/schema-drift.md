**Author:** Grok.

# Schema-drift diagnostics enhancement

## Scope and boundary

This enhancement converts existing `SourceParityStatus.issues` producer strings into a bounded, typed operator-facing diagnostic model. It does not run SQL, initiate a source check, apply a migration, reconfigure Supabase, or change source authorization. The raw parity strings remain server-side inputs only.

The server mapper recognizes only exact, reviewed producer patterns and generated `circles_app` table/metadata names. An unrecognized value becomes `UNRECOGNIZED_SOURCE_PARITY_ISSUE` with fixed text; its original text is not returned. Output is capped at 100 findings and reports `truncated: true` when additional source issue strings were omitted.

## Exact exports

### Shared contract — `shared/enhancements/schema-drift.ts`

- `MAX_SCHEMA_DRIFT_DIAGNOSTICS` (`100`)
- `SchemaDriftBlock` (`"read" | "write" | "none"`)
- `SchemaDriftCapability`
- `SchemaDriftGroup` — either `{ kind: "table", table: MobileTable, label }` or a fixed capability category
- `SchemaDriftCode`
- `SchemaDriftRemediationKey`
- `SchemaDriftDiagnostic` — `code`, `group`, `blocks`, `summary`, optional `expected`/`observed`, and `remediationKey`
- `SchemaDriftRunbookGuidance`
- `SourceParityDiagnostics` — `issues`, `truncated`, and de-duplicated runbook `guidance`
- `DecoratedSourceParityStatus` — all `SourceParityStatus` flags except raw `issues`, plus sanitized `diagnostics`

### Server mapper — `server/admin/schema-drift.ts`

- `diagnoseSourceParity(status: SourceParityStatus): SourceParityDiagnostics`
- `decorateSourceParity(status: SourceParityStatus): DecoratedSourceParityStatus`

`decorateSourceParity` intentionally preserves `schema`, `projectRef`, `checkedAt`, `capturedAt`, `source`, `ready`, `sourceWritesReady`, `policies`, and `tableCount`, while intentionally removing the raw `issues` property. It never turns a false readiness flag into true.

### UI — `client/src/admin/SchemaDriftPanel.tsx`

- Named/default `SchemaDriftPanel`
- `SchemaDriftPanelProps`:

```ts
{
  status: SourceParityStatus;
  diagnostics?: SourceParityDiagnostics;
}
```

The panel reads only source/read/write/timestamp flags from `status`; it never reads or parses `status.issues`. If `diagnostics` is absent during a compatibility transition, it renders a fixed safe fallback and, for a captured status, `CAPTURED_METADATA_ONLY`.

## Parent-owned mounting seam

The parent owns `server/admin/routes.ts`, `client/src/pages/admin/DataWorkspace.tsx`, and `client/src/admin/useData.ts` integration.

1. Keep the current authenticated `GET /api/admin/schema` source status call and authorization controls.
2. Immediately before JSON serialization, pass the existing result through `decorateSourceParity(status)`. Do **not** return `status.issues` alongside it.
3. Update the client’s schema response type to the decorated status shape, preserving the existing same-origin `adminDataFetch` call. `adminDataFetch` already sends `credentials: "include"` and the established custom JSON headers through `authHeaders()`; this enhancement must not bypass it with direct `fetch`.
4. Mount the panel inside the existing Data & schema workspace:

```tsx
<SchemaDriftPanel
  status={schemaStatus}
  diagnostics={schemaResponse.diagnostics}
/>
```

For the existing captured/demo fallback before route integration, call the panel with `status` only. This is explicitly synthetic/captured metadata presentation, not live readiness proof.

## Response shape

The intended `GET /api/admin/schema` response after parent integration is conceptually:

```json
{
  "schema": "circles_app",
  "projectRef": "...",
  "checkedAt": "2026-10-26T12:00:00.000Z",
  "capturedAt": "2026-10-24",
  "source": "live",
  "ready": false,
  "sourceWritesReady": false,
  "policies": { "...": "existing policy map" },
  "tableCount": 27,
  "diagnostics": {
    "issues": [
      {
        "code": "TABLE_MISSING",
        "group": { "kind": "table", "table": "users", "label": "Table: users" },
        "blocks": "read",
        "summary": "A captured table was not found by the live metadata check.",
        "expected": "Captured relation present",
        "observed": "Not found",
        "remediationKey": "restore-schema-contract"
      }
    ],
    "truncated": false,
    "guidance": [
      {
        "key": "restore-schema-contract",
        "title": "Restore the reviewed schema contract",
        "steps": ["..."]
      }
    ]
  }
}
```

No bearer token, provider subject, session fingerprint, IP address, raw SQL, raw function name, or raw database error belongs in this response. `expected` and `observed` are omitted unless the producer text positively establishes them.

## UI behavior

The panel uses existing coral/porcelain panel, badge, note, and native `details`/`summary` patterns. It presents:

- captured metadata separately from a live check;
- a validated UTC `checkedAt` only for live responses;
- a fixed safe inspection-error statement when a typed `LIVE_METADATA_UNAVAILABLE` diagnostic exists;
- read drift separately from the case where reads report ready but `sourceWritesReady` is false;
- grouped table/capability accordions with finding counts and keyboard-accessible native disclosure controls;
- bounded remediation guidance selected by the returned `remediationKey`s.

## Focused test evidence

The assigned tests are:

```sh
pnpm vitest run server/admin/schema-drift.test.ts server/admin/schema-drift-ui.test.ts
```

`schema-drift.test.ts` covers known table/capability grouping and blockers, runbook keys, removal of raw issue strings from decorated responses, bearer/SQL/function-string sanitization, the 100-item cap/truncation indicator, false readiness with no producer issue text, and captured-without-live proof.

`schema-drift-ui.test.ts` is a jsdom/Testing Library test. It covers live `checkedAt` presentation, read drift versus disabled writes, native accordion disclosure/counts, safe missing-diagnostics fallback that does not render `status.issues`, captured labels, and the typed live-inspection-error state.

## Remaining gaps

- Parent route and DataWorkspace integration are intentionally not changed by this unit. Until the parent switches `GET /api/admin/schema` to `decorateSourceParity`, existing route payloads still contain the legacy raw `issues` field and the panel can only use its safe fallback.
- No live Supabase or production database operation was executed. A live/captured label remains only as truthful as the existing status producer.
- This dashboard diagnoses metadata/capability readiness; it does not demonstrate a successful source write or authorize any source change.
