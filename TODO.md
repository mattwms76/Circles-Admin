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

TypeScript checks and 90 credential-free unit/rendering/HTTP tests pass. The finished interface and all 11 route declarations are served in Preview. An independent read-only integration review was completed; confirmed OAuth, legacy-route, role-protection and SQL permission seams were corrected. Twelve actual PostgreSQL 16 checks pass in a disposable Unix-socket cluster: migration/readiness, snapshot/privacy, owner session metadata, protected owner fields, source SELECT-only permissions and excluded message tables, settings/idempotent replay, immutable audit, reversible post state, durable session revocation, disabled-before-activation mutations, append-only report decisions, and desired stream state. No production credential or database was used. Real operator login, production deployment and mobile enforcement remain open.

Overview snapshots are bounded to 100 recent records per directory, 20 memberships per circle and 200 audit records. Live Users/Circles/Content/Reports/Live and Data & schema now use historical server-side search/pagination over approved source resources; protected/aggregate-only values are explicitly excluded. Analytics covers the full latest 90 days and platform totals are separate database aggregates.

## Supabase parity request — 24 October 2026

- [ ] Full parity with the actual Circles Supabase database: account for every selected model's tables, fields, data types, enum/check values, relationships, defaults, role/resource permissions, authorized operations and pagination; preserve protected/private and append-only resources instead of granting unrestricted CRUD.
- [x] Resolve the material model boundary: real Supabase has 27 `circles_app` tables, 54 UUID-based `public` tables and five supporting `private` tables. Current mobile source and console target `circles_app`; the proposed `circles_admin` schema is absent in production. Do not merge identities or silently reclassify the public model as unused.
- [x] Implement and rehearse the selected adapters and UI coverage against actual metadata using isolated fixtures; keep production unchanged until specific live changes are authorized. Supabase metadata access has been authorized, but runtime credentials, live migration, role provisioning, enforcement and real-account verification remain open.

### Selected parity implementation

The user chose current mobile-app model only (`circles_app`) on 24 October 2026. The `public`/`private` UUID model is not selected for administration. Preserve existing visual design and separate operator identity. Full parity means all 27 selected tables are explicitly accounted for as managed, aggregate-only, append-only, operational or protected, with their actual columns and constraints visible in the coverage contract; it does not mean unrestricted editing of private/system data.

- [x] Database & schema workspace: display verified 27-table inventory, real column/type/enum/nullability/default/relationship and RLS metadata, coverage/privacy classification, connection/readiness issues and source-vs-runtime parity. Clearly distinguish captured schema evidence from current live introspection.
- [x] Server-backed Data Explorer: search, pagination and bounded total counts over approved `circles_app` resources, with allowlisted fields and role-aware read permissions; never load secret/session/signaling payloads or private messages. Remove the 100-record historical directory limitation via server-backed access.
- [x] Source-field management: named validated edits for actual safe profile/onboarding and circle/home fields, membership transitions and comments where supported by domain invariants; every approved write rechecks active operator authority inside a serialized transaction and includes an immutable audit reason.
- [x] Mobile moderation parity: expose real moderation cases/actions alongside raw reports, distinguish source decisions from admin desired states and prevent inconsistent/self-review operations. Never claim an admin overlay is already enforced by mobile source.
- [x] Source-equivalent disposable PostgreSQL fixture and metadata checks: use all current mobile model tables/columns/constraints, test restricted roles, protected-field exclusion, searchable historical pagination, role/resource validation and mutation rollback. Keep live schema changes and runtime connection verification open until explicitly authorized and actually completed.

### Final parity evidence

The selected implementation covers 27 tables / 183 columns / 8 enums / 95 constraints / 70 indexes. All 90 tests, TypeScript and build pass. The UTF-8 source-shaped PostgreSQL 16 rehearsal under a non-superuser owner passes 12 control-plane plus 13 native checks. Actual Supabase metadata confirms UTF8, 27 mobile tables and zero admin tables; production was not modified. Native profile/member IDs are explicitly user IDs, unequal/colliding fixtures pass, and SQL enum/NULL-role, scoped home/report, role-loss replay, immutable auditing and lock-only privileges are proven against real isolated PostgreSQL.

Source-field management is intentionally public-profile name/handle/bio, circle welcome/rules/pin and membership transitions. Onboarding/preferences/auth/media ownership are protected and comments are scoped read-only, not arbitrary impersonating edits. Unsupported suspension/verification/pause/restore exist only in demo; current source statuses are not overlaid. The original demonstration outcome checkmarks do not certify unsupported live fields.

Schema-aligned implementation is complete; the Full parity and Production activation outcomes above remain open for dedicated credentials, approved additive production SQL, operator provisioning and real-account/device verification. No full live parity or production publication is claimed.
