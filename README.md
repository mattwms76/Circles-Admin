# Circles Admin

A standalone React/TypeScript administration console for the Circles mobile social app. The original Circles coral, porcelain and ring identity are retained. This project has its own web origin, build and server; it does not replace or change the mobile app.

## Run

Use Node.js 22 and the pinned pnpm 10.18.0 toolchain.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

The frontend and Express API share port 3000. `pnpm check`, `pnpm test` and `pnpm build` are credential-free. Production uses `pnpm start` after building; the included Dockerfile installs dependencies, builds both client and server and honors `PORT`.

## Workspaces

The initial view is explicitly labeled **Demo workspace**. Sample records are saved only in the current browser. User suspension, circle pausing, post removal/restoration, report review, live-session ending, operator provisioning and settings changes update that isolated workspace and append audit records. The demo is not a live login and is never a backend authorization bypass. Resetting the sample workspace does not touch mobile-app data.

The live workspace validates a real Manus identity, the standalone application identity and an explicitly provisioned operator role. It requires a dedicated PostgreSQL connection to the existing Circles database and the additive `circles_admin` migration. It does not use the mobile signing secret or a Supabase service key. Refer to `docs/production-activation.md` and `integration/` for configuration, grants and enforcement integration. No live database was connected or modified during creation.

A platform operator is different from a circle owner or moderator. Owner operators provision the admin team. Administrators manage accounts, circles and settings. Moderators manage content, reports and live sessions. Analysts have read-only access. Server-side authorization is decisive; hiding a button is not a permission boundary.

## Console areas

Overview provides activity charts, community health, report attention items, growing circles and recent audit events. Users and circles have searchable directories, filters and detail views. Content has a review gallery and reversible removal states. Reports capture decisions and notes. Live streams expose administrative metadata and ending controls, not simulated playback. Analytics has selectable date windows and CSV export. Team management provisions known OAuth identities; it does not claim to send invitations. Settings covers general configuration and operational toggles. Audit records show actor, target, action, reason and timestamp.

Private direct-message bodies, private media ciphertext and WebRTC signaling payloads are never exposed in this console. Public community images are reused from the original app as fictional sample content, with its existing license/production-replacement caveat. Replace sample photography with owned or licensed assets for a commercial launch.

## Production boundary

Account suspension, circle status, reversible content removal and operational feature switches use an additive admin state layer. The mobile API must consume that layer to enforce behavior. Live enforcement controls fail closed until explicit integration activation. A saved setting is not proof that the mobile app has applied it. Existing circle-level moderation case history remains separate from the platform-level report-review layer; the admin console does not rewrite previous circle-moderator decisions.

The migration and integration files are delivered as source, not automatically applied to production. Real administrator login, TLS/database grants, migration rehearsal, mobile enforcement integration and deployment verification remain activation steps. The original mobile repository was inspected read-only at source commit `3992f685ecf3863de1e2c589a12cd32de5cad282`.

## Structure

`client/src/admin/` owns shared demo behavior, live request handling and UI helpers. `client/src/pages/admin/` contains dashboards and operations pages. `shared/admin.ts` is the bounded frontend/backend contract. `server/admin/` owns authentication, permissions, persistence and live API routes. `integration/` contains additive SQL and mobile enforcement adapters. `docs/` documents production activation. `client/public/manus-routes.json` declares the full page route set.

## Validation and limits

`pnpm check` and 69 unit/rendering/HTTP tests pass. With local PostgreSQL 16 tools available, `bash scripts/rehearse-admin.sh` creates a disposable cluster with no TCP listener and runs 12 real-database integration checks. It uses only the bundled, source-attributed baseline and synthetic fixture rows, then removes the cluster. This is not verification against the production Circles database.

Live snapshots currently contain at most 100 recent records per directory, 20 memberships per circle and 200 audit entries. Local search/pagination works over those loaded records; unbounded historical server-side search/export is not implemented. Analytics covers 90 days, while total counts query the entire source tables.
