**Author:** Grok.

# Parity workstream C — legacy operations retirement and policy-only source access

## Scope and boundary

This workstream implements **OPS-001**, **OPS-002**, and
**MOD-LEGACY-REPORT-OVERLAY** from
`/home/ubuntu/audits/circles-full-parity-2026-10-27/initial-parity-fixes.json`.

The live `/api/admin/snapshot` endpoint is now an **admin-local control-plane
summary**, not a source projection, source readiness check, source analytics
feed, or moderation overlay. It reads only bounded `circles_admin` operator,
audit, and settings records. The separate `/api/admin/data`, `/api/admin/schema`,
and native-action paths retain their existing scoped/readiness contracts and
are not changed here.

The isolated demo remains populated and retains the existing demo reducer and
legacy action union. Its legacy Reports view is explicitly labeled isolated
sample data; it is never presented as source moderation state.

## Exact live snapshot compatibility envelope

The populated demo contract is unchanged. For a live response,
`loadAdminSnapshot` returns this shape (operator/audit/settings values are
bounded local records, not source rows):

```ts
{
  actor: {
    id: string,
    name: string,
    role: "owner" | "admin" | "moderator" | "analyst",
    openId?: string,      // current upstream authenticated operator mapping
    operatorId?: string,  // current authenticated control-plane UUID
  },
  users: [],
  circles: [],
  posts: [],
  reports: [],
  streams: [],
  team: AdminOperator[],
  audit: AuditEntry[],
  settings: PlatformSettings,
  analytics: [],
  totals: null,
  connection: {
    mode: "live",
    ready: true,          // control-plane connection only
    writesReady: boolean, // local role-approved control-plane writes only
    message: string,
  },
  source: {
    status: "unavailable",
    projection: "private-projection",
    readReady: false,
    writesReady: false,
    workspacePath: "/data",
    message: string,
  },
}
```

The empty source-shaped arrays are a compatibility envelope for the existing
app shell; they are not a source overview or an assertion that any source
scope has zero rows. `totals: null` avoids zero-valued global metrics, and the
empty `analytics` array is never rendered as an empty chart in live private
projection mode. The `source` object explicitly says that the snapshot has
not queried, projected, or assessed the source.

The route now passes the already-authenticated `operatorId` into the snapshot
loader. That UUID is returned as `actor.operatorId` without a post-response
mutation. `connection.ready` and `connection.writesReady` describe only the
admin-local control plane; they do not report native/source readiness.

## Client behavior

For a live snapshot whose source projection is private:

- Dashboard and Analytics render an explicit unavailable state with a link to
  `/data` instead of source metrics, charts, chart disclosures, or global CSV
  export.
- Users, Circles, Content, Reports, and Live operation pages render an
  explicit Mobile data workspace redirect. They do not render an empty source
  table as though it were an actual empty result.
- The Reports redirect identifies `moderationCases` plus the existing
  `moderation.resolve` native operation as the exact-Circle moderation path.
- Team, Audit, session, export, review-handoff, and local settings behaviors
  continue to use their existing bounded control-plane readers and controls.

## Legacy report-overlay retirement

`report.resolve` remains in `AdminAction` only for the isolated demo reducer.
It is now in `RETIRED_LIVE_ADMIN_ACTION_TYPES`.

- `POST /api/admin/action` returns **410** after the existing origin/header/
  JSON gate and before authentication or pool selection for both top-level and
  enveloped `report.resolve` input.
- `executeAdminAction` returns **410** before `pool.connect()`, audit lookup,
  source authorization, or any write.
- The legacy report-review authorization and `circles_admin.report_reviews`
  execution branches were removed from the live service. No snapshot report
  subject identity, source-user name fallback, report reason, or overlay
  status remains.
- This workstream adds no global moderation path. Exact-Circle source
  moderation remains the pre-existing `moderation.resolve` operation in the
  selected `moderationCases` Data Workspace flow.

## Parent / Worker B rehearsal handoff

Worker B owns the source-native SQL rehearsal updates. Its snapshot assertions
must use the compatibility envelope above rather than the former broad source
projection:

1. Assert `users`, `circles`, `posts`, `reports`, `streams`, and `analytics`
   are empty arrays; assert `totals === null`.
2. Assert `source.status === "unavailable"`,
   `source.projection === "private-projection"`, `source.readReady === false`,
   `source.writesReady === false`, and `source.workspacePath === "/data"`.
3. Treat `connection.ready` as control-plane availability only. Do not infer
   source, native-operation, or SQL-installation readiness from it.
4. Assert the current operator UUID maps to `snapshot.actor.operatorId`.
5. Keep the report-overlay retirement assertion: direct `report.resolve`
   returns 410 and produces no `circles_admin.audit` or
   `circles_admin.report_reviews` row.

The parent-updated `scripts/rehearse-admin.ts` already switched its source row
and global analytics assertions to empty arrays and verifies the
`report.resolve` no-write 410 behavior. It should additionally assert the
`totals` and `source` descriptor items above if those assertions are not
already present. This document is not evidence of SQL activation, provider
configuration, a production connection, or a live source installation.

## Focused verification

Executed only the affected test targets (no full suite, build, service start,
production SQL, provider grant, or account operation):

```text
pnpm vitest run \
  server/admin/service.test.ts \
  server/admin/retired-actions.test.ts \
  server/admin/routes.test.ts \
  server/admin/phase01-retired-routes.test.ts \
  server/admin/control-ui.test.ts

Test Files  5 passed (5)
Tests       49 passed (49)
```

The focused coverage verifies the no-`circles_app` snapshot boundary, the
source-private flags and null totals, operator UUID propagation, direct and
HTTP pre-auth/pre-pool `report.resolve` retirement, and the live Dashboard /
Reports workspace redirect.
