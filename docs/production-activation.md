# Circles standalone admin: production activation

## Selected source model

This standalone web panel targets only the current mobile app’s PostgreSQL `circles_app` model. The user selected that boundary on 24 October 2026. The Circles Supabase project is `vvclcsqletcxzoaayqzq`; its alternate `public`/`private` UUID models are excluded. Source code originally reviewed: `3992f685ecf3863de1e2c589a12cd32de5cad282`.

The 27-table/eight-enum contract now comes from actual read-only Supabase metadata, including columns, types, defaults, varchar bounds, constraints, indexes and RLS. The connector was used for schema metadata only, not production application records. The panel’s runtime database credential is still absent. No production migration, data write or mobile deployment has been performed.

## Ordered activation

First run `bash scripts/rehearse-admin.sh` against its disposable local cluster. Never supply a production DSN to this script. Review the source parity report and additive SQL with a database owner before activation.

As an authorized PostgreSQL owner, after backup/change approval:

```sh
psql "$OWNER_DSN" -v ON_ERROR_STOP=1 -f drizzle/migrations/0001_circles_admin_schema.sql
psql "$OWNER_DSN" -v ON_ERROR_STOP=1 -f integration/circles-admin-grants.sql
psql "$OWNER_DSN" -v ON_ERROR_STOP=1 -f integration/circles-admin-parity-grants.sql
```

The first script adds only the separate `circles_admin` control plane. The second creates the dedicated `circles_admin_runtime` role and initial read-only access. The third adds the reviewed parity projections and named source operations, not blanket `circles_app` CRUD. It creates routines directly under the sealed non-login executor using temporary SET/schema-CREATE authority, then restores the non-superuser owner and revokes those temporary capabilities inside one transaction. It must preserve native mobile policies and append-only moderation/audit history. It is not automatically executed by the application.

Set the dedicated role’s password/rotation policy through approved secret management. Provision exactly one owner using the reviewed template in the initial grant script; use a real Manus `open_id` linked to the corresponding `circles_app.users.openId`. There is no “first login becomes admin” behavior. Do not reuse the mobile runtime credential, database owner login or Supabase service-role key.

Configure only the dedicated database credential and the exact approved frontend origin in deployment secrets:

```text
CIRCLES_ADMIN_DATABASE_URL=postgresql://circles_admin_runtime:...@verified-host:5432/database
CIRCLES_ADMIN_FRONTEND_ORIGIN=https://admin.example.com
```

Manus hosting supplies the standalone app’s identity, JWT signing and OAuth settings. Preserve those values: do not substitute the mobile app ID or signing secret. `DATABASE_URL`, MySQL starter/demo databases and Supabase client API keys are not the panel’s runtime connection path. TLS is certificate-verified using the bundled, fingerprint-checked Supabase CA; custom CAs require the existing explicit path/fingerprint settings.

## Native operations versus prototype desired states

`CIRCLES_ADMIN_ENFORCEMENT_READY` controls unsupported mobile desired states only; ordinary team/settings/review persistence in the administrator control plane does not require that consumer flag. Keep it unset/false unless a separately reviewed mobile adapter actually consumes those states. The current mobile tables have no suspension, verification, circle pause, post visibility or soft-delete/restore columns. Prototype buttons are disabled in live mode, and native stream/source statuses must not be overridden by admin requests.

Native source operations use `POST /api/admin/native-action` and independently verified named-operation privileges. They derive the mobile user from the current session, check active operator/session authority and exact resource scope inside the transaction, and record immutable audit/idempotency evidence. Native circle administration still requires real source owner/moderator authority; a console role cannot impersonate a circle role.

Post removal through native moderation is irreversible and cascades related rows. It resolves the actual `moderationCases`/`moderationActions` lifecycle atomically and has no restore action. The old platform report review queue remains separate from native cases. Stream force-end is disruptive and must perform source lifecycle/lease/signaling cleanup rather than write an overlay.

## Verification endpoints

Public, credential-free operational status is available at `/api/health` and `/api/admin/status`. All source data/metadata and mutation endpoints require a durable authorized operator session:

```text
GET /api/admin/session
GET /api/admin/readiness
GET /api/admin/snapshot
GET /api/admin/schema
GET /api/admin/data?table=users&offset=0&limit=25&q=
POST /api/admin/native-action
POST /api/admin/logout
```

The full-schema workspace distinguishes captured metadata from live introspection. Source readiness compares the selected contract rather than treating “server started” or “connection opened” as data readiness. Live Users/Circles/Content/Reports/Live and Data & schema provide server-backed historical search and pagination; Overview remains a bounded recent summary. Private/aggregate-only resources do not become raw-data browsers.

Mutation requests require the configured exact Origin, JSON Content-Type, `x-circles-admin: 1` and a UUID `x-request-id`. Logout revokes durable sessions. Session cookies use public-HTTPS cross-site Preview-compatible attributes; unprovisioned or revoked identities fail closed. Authentication remains separate from circle membership authority.

## Privacy and rollback

Messages/conversations, authentication fingerprints, signaling payloads, private onboarding/preferences, raw social graphs and upload locators are not exposed in a general browser. Moderation/detail scopes and analyst redaction are enforced server-side. Schema metadata is not a permission to read protected row values.

Do not drop `circles_admin` for routine rollback: it contains immutable audit and session-revocation history. Disable the deployment/revoke the dedicated login and unset its secret first. Destructive schema changes require their own retention/incident review.

Before claiming full live parity, verify the real approved origin/account, unprovisioned-account denial, current metadata readiness, exact native circle role checks, safe isolated mutation/retry behavior and durable logout revocation. Those production activation and real-account checks remain open until actually performed.

The latest local validation is 90 unit/rendering/HTTP tests, TypeScript/build, and 12 control-plane plus 13 native UTF-8 PostgreSQL checks under a non-superuser owner. Supabase still has zero admin tables and the application credential is absent. Native stream force-end additionally requires the linked mobile user to already be an approved platform administrator; never promote it automatically during bootstrap.
