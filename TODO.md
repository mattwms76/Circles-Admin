# Circles Admin

The confirmed blueprint is the approved plan. The existing Circles coral (#ED604A), porcelain (#F9F8F5), charcoal (#242825), sage and ring brand are retained. This is a separate React web application with an Express API, not a change to the mobile app or its app identity. The optional managed Database power-up was not selected. Existing Circles PostgreSQL can be connected using a dedicated credential after an isolated migration rehearsal and explicit activation; no production records or schema are changed in this task.

- [x] Secure administrator sign-in, session handling, and role-based access control. Production requests validate Manus JWTs, application identity and expiry; administrator authorization is server-side and fails closed. Logout revokes durable admin sessions. Demo is an explicitly labeled client-only workspace, never an authentication bypass for live APIs.
- [x] Overview dashboard with key platform metrics, recent activity, and items requiring attention; date selection changes the displayed analytics and CSV export uses current data.
- [x] User directory with search, filtering, profile inspection, account status controls, and administrative actions; dangerous actions require a reason and confirmation, protect self and owner accounts, and produce audit records.
- [x] Circle management with searchable listings, membership visibility, status controls, and circle-level administrative actions; preserve circle owners and distinguish platform roles from circle membership.
- [x] Content moderation workspace for reviewing posts and other user-generated content, with removal and restoration actions; private direct-message bodies are not available to administrators.
- [x] Reports and moderation queue with report details, resolution states, reviewer notes, and enforcement actions; prevent self-review, keep resolved decisions and reviewer history.
- [x] Administrative analytics with date filters and visual summaries of users, circles, engagement, and moderation activity.
- [x] Platform configuration area for manageable app-wide settings and operational controls; settings save persistently in demo workspace or connected database and distinguish configuration from mobile-enforced operation.
- [x] Audit log recording administrator actions with actor, target, action, and timestamp details, filters and CSV export. Live database role cannot update or delete audit records.
- [x] Responsive, accessible standalone console with navigation, global search, detail drawers, loading/error/empty states, role permissions and live connection status. Include a read-only integration reviewer after implementation.
- [x] Integration delivery: credential-free build/tests, additive PostgreSQL migration and activation documentation, health/readiness endpoints and unchanged mobile source. Standalone source committed and accepted on canonical main.
- [ ] Platform checkpoint confirmation: canonical Git push was accepted, but no structured checkpoint receipt was returned; Version history confirmation remains unverified.
- [ ] Production activation: dedicated PostgreSQL credentials, applied migration, explicitly provisioned operator roles, mobile enforcement integration and real-account verification. Remains open until genuinely completed; no demo rows are inserted into production.

## Evidence

TypeScript checks and 69 credential-free tests pass. The finished interface and all 10 route declarations are served in Preview. An independent read-only integration review was completed; confirmed OAuth, legacy-route, role-protection and SQL permission seams were corrected. Twelve actual PostgreSQL 16 checks pass in a disposable Unix-socket cluster: migration/readiness, snapshot/privacy, owner session metadata, protected owner fields, source SELECT-only permissions and excluded message tables, settings/idempotent replay, immutable audit, reversible post state, durable session revocation, disabled-before-activation mutations, append-only report decisions, and desired stream state. No production credential or database was used. Real operator login, production deployment and mobile enforcement remain open.

Live snapshots are bounded to 100 recent records per directory, 20 memberships per circle and 200 audit records; current search and page controls apply to loaded snapshots, not unbounded historical queries. Analytics covers the full latest 90 days and platform totals are separate database aggregates.
