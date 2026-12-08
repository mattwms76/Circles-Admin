**Author:** Grok.

# Audit export enhancement

## Current integration status

The protected audit-export route, its OPTIONS handling, and the `Operations.tsx` panel mount are integrated in the current source. The original parent-handoff implementation sketch below remains as historical review evidence. Real provider, database, and production activation proof remains separate.

## Scope and guarantees

This enhancement adds a bounded audit-review export unit for the standalone Circles Admin console. It does not modify the existing moderator audit-summary reader, database schema, production data, Supabase configuration, or provider accounts.

The server accepts only an authenticated `AdminIdentity` supplied by the existing SDK route authentication. It rejects an `operatorId`, role, provider identity, or any other caller-supplied identity field in the JSON body. Inside one serializable transaction it calls `requireEnhancementActor(client, actor, true)` from `server/admin/enhancement-auth.ts`, then permits only a freshly read `owner` or `admin` role. A cached owner role that has been downgraded to moderator/analyst, a revoked operator, or a missing/expired durable session fails before the raw audit query.

The selected projection is exactly the established owner/admin audit projection:

- `id`, `actor`, `actorRole`, `action`, `target`, `targetId`, `note`, and `createdAt`;
- no provider subjects, session fingerprints, tokens, IP addresses, or additional identity fields.

Each successful service call inserts an immutable `audit.export` outcome row in the same transaction, after loading the bounded chunk and before commit. If that insert fails, `enhancementTransaction` rolls back and no successful export response is returned. A multi-chunk UI export therefore records one outcome per bounded server request/chunk; it does not manufacture a successful outcome client-side.

## Owned exports

### `shared/enhancements/audit-export.ts`

- `AUDIT_EXPORT_MAX_DAYS` (`366`)
- `AUDIT_EXPORT_MAX_ROWS` (`1000`)
- `AUDIT_EXPORT_CHUNK_SIZE` (`100`)
- `AUDIT_EXPORT_MAX_CHUNKS` (`10`)
- `AUDIT_EXPORT_MAX_ACTION_LENGTH` (`64`)
- `AuditExportRequest`
- `AuditExportResponse`

`AuditExportRequest` is:

```ts
{
  start: string;     // canonical UTC ISO timestamp, inclusive
  end: string;       // canonical UTC ISO timestamp, exclusive
  action?: string;   // optional exact match, trimmed and max 64 code points
  cap: number;       // explicit integer 1..1000
  cursor?: string;   // opaque continuation only
}
```

`AuditExportResponse` is:

```ts
{
  entries: AuditEntry[];
  nextCursor: string | null;
  cap: number;
  truncated: boolean;
  asOf: string;
}
```

`asOf` is the UTC transaction snapshot boundary; rows are strictly earlier than it. `truncated` is true only if the explicit total cap omitted additional matching rows. `nextCursor` is opaque and is not a session token, fingerprint, provider subject, or UI display field.

### `server/admin/audit-export.ts`

- `parseAuditExportInput(raw: unknown)` validates the allowed JSON body fields, canonical UTC interval, positive/non-reversed period of no more than 366 days, optional exact action, required cap, and bounded cursor string.
- `loadAuditExport(pool, actor, rawInput)` executes the fresh-authority check, stable export query, and immutable outcome audit insert inside `enhancementTransaction`.

Cursor continuation is signed with the authenticated durable session fingerprint on the server and contains only the canonical filters, cap, `asOf`, `(created_at,id)` key, and remaining cap. The service validates its signature and requires exact equality of start, end, action, and cap before applying it. This prevents cursor filter substitution or cap extension. Every SQL value is parameterized.

The data query uses `ORDER BY a.created_at DESC, a.id DESC`, applies a matching `(created_at,id)` seek predicate, reads at most `min(100, remaining) + 1` rows, and holds a cursor chain to the original explicit cap of at most 1000. It never returns an unbounded result.

### `client/src/admin/AuditExportPanel.tsx`

- Named/default export: `AuditExportPanel`
- Props: `AuditExportPanelProps` / `{ data: AdminSnapshot }`

For a live owner/admin, the panel posts to the route below with `adminDataFetch`, same-origin cookies, `Content-Type: application/json`, and `x-circles-admin: 1`. It does not use the capped `data.audit` snapshot for live export. It makes a fixed maximum of `ceil(cap / 100)` calls (no more than ten) while an opaque cursor is returned, then exports the aggregate to the existing `downloadCsv` helper. That helper supplies BOM/CSV escaping and prefixes spreadsheet formula-leading values.

The form presents UTC start date and inclusive UTC end date inputs. The UI converts the inclusive end date to an explicit exclusive next-midnight UTC `end` parameter. It exposes exact action and fixed row-cap options (100, 250, 500, 1000), then clearly reports returned count, selected cap, truncation, and `asOf`.

In demo mode the component never requests `/api/admin/audit/export`. It filters only the local synthetic `data.audit` sample and labels the resulting file as a demo sample, not a live audit-history export or proof of a live connection. Live moderator/analyst roles see a restriction message and no export control.

## Historical parent handoff (integrated in current source)

The parent owns route assembly and `Operations.tsx`; this unit intentionally does not edit either file. To mount it in the existing audit workspace, add this adjacent to the audit controls/loaded-page CSV affordance in `client/src/pages/admin/Operations.tsx`:

```tsx
import AuditExportPanel from "@/admin/AuditExportPanel";

// Inside AuditPage JSX:
<AuditExportPanel data={data} />;
```

The parent-owned `server/admin/routes.ts` must import `loadAuditExport` and add the endpoint to the existing POST CORS/options list. Its handler must reuse the existing `actionRequestIsSafe`, `actorFor`, `getAdminPool`, `noStore`, and `errorResponse` conventions:

```ts
app.post("/api/admin/audit/export", async (req, res) => {
  if (!actionRequestIsSafe(req, res)) {
    noStore(res)
      .status(403)
      .json({ error: "Administrative request was not accepted" });
    return;
  }
  try {
    const actor = await actorFor(req); // never req.body operator identity
    const pool = getAdminPool();
    if (!pool) throw new AdminDatabaseUnavailableError();
    noStore(res).json(await loadAuditExport(pool, actor, req.body));
  } catch (error) {
    errorResponse(res, error);
  }
});
```

The handler must retain `Cache-Control: no-store`, existing exact-origin and custom-header CSRF protections, and the route’s current authentication/error policy. No migration is required: `circles_admin.audit` is already immutable and appendable by the approved runtime role.

## Focused test evidence

The following source-only command was run after implementation:

```bash
pnpm exec vitest run server/admin/audit-export.test.ts server/admin/audit-export-ui.test.ts
```

It passed **8 tests in 2 files**:

- request validation for canonical UTC dates, 366-day maximum, 64-character exact action, explicit cap, and rejection of body identity fields;
- stale cached owner versus refreshed moderator durable-role denial before audit projection;
- signed cursor/filter binding and stable `(created_at,id)` seek SQL;
- fixed `100 + 1` chunk query under the 1000-row signed cap;
- rollback/no commit when immutable export-outcome auditing fails;
- synthetic demo labeling and formula-safe CSV content (`'=SUM(A1:A2)`);
- live JSON/CSRF request headers and explicit cap result rendering;
- moderator client-side endpoint denial.

## Remaining activation gates

- The original unit’s focused evidence did not itself include the full test suite, TypeScript check, formatter, production build, or database rehearsal; those checks belong to the parent’s final integration pass.
- No production SQL, database connection, Supabase credential, MFA account, provider session, live audit row, or real browser/provider verification was used. Existing production activation and provider-proof gates remain open.

## Parent integration and actual PostgreSQL corrections

The protected POST route and Audit panel mount are integrated. Cursor IDs now accept the complete canonical PostgreSQL UUID domain, and seek timestamps preserve six-digit PostgreSQL microseconds from a server-side SQL projection; JavaScript display timestamps are not reused as lossless seek keys. The disposable fixture exports 150 unique entries through two capped chunks from 235 records created within one millisecond, while atomically recording both immutable outcomes.

The export panel aborts/suppresses old-account, old-role, old-mode, replaced-operation and unmounted completion before any file download. Focused DOM tests verify that no CSV is downloaded after an identity change or route unmount. Final live-provider and production installation proof remain separate.
