# Circles standalone admin: production activation

## Scope and reviewed source

This is a standalone web-admin control plane. It was designed against Circles source commit **`3992f685ecf3863de1e2c589a12cd32de5cad282`** on `main`, specifically its PostgreSQL `circles_app` tables and `server/certificates/supabase-root-2021.crt`. It does **not** modify the mobile repository, mobile app identity, its MySQL starter schema, production records, or source Circles application schema in this delivery.

The implementation passed TypeScript checks, 69 credential-free unit/rendering/HTTP tests and 12 checks against a disposable PostgreSQL 16 cluster using the reviewed baseline and synthetic fixtures. Preview was started and HTTP readiness verified. No production database URL, credential, network connection, migration, service restart, or live database write was attempted.

## Preconditions

1. Perform an isolated PostgreSQL rehearsal using a disposable copy of the current Circles schema. Verify the source table names, existing RLS policies, and the SQL below with synthetic rows.
2. Have a PostgreSQL owner apply the additive admin migration, then the grant script. Do not use the Circles mobile runtime role and do not reuse a mobile database URL.
3. Provision exactly one `circles_admin.operators` owner with a real Manus `open_id`. The application never provisions an owner or administrator at first login.
4. Confirm the operator also has a linked `circles_app.users` row with the same `openId`. The admin session endpoint rejects an unlinked operator rather than inventing a mobile user ID.
5. Configure the exact frontend origin; reflected request hosts are not trusted.

## Ordered activation

Run the following as the authorized PostgreSQL schema owner, after review and backup/change approval:

```sh
psql "$OWNER_DSN" -v ON_ERROR_STOP=1 -f drizzle/migrations/0001_circles_admin_schema.sql
psql "$OWNER_DSN" -v ON_ERROR_STOP=1 -f integration/circles-admin-grants.sql
```

The grants script creates the login role name `circles_admin_runtime` if absent. Set its password and rotation policy through approved secret management; do not put credentials in SQL history. Then insert a single named owner using the commented template at the end of `integration/circles-admin-grants.sql`. Add non-owner operators only through the console after owner sign-in, or through an independently reviewed bootstrap statement.

Set the dedicated connection and frontend origin through the deployment secret store. Managed Manus hosting already supplies the app ID, signing secret and OAuth service values; never replace them with the mobile app identity or signing secret:

```text
CIRCLES_ADMIN_DATABASE_URL=postgresql://circles_admin_runtime:...@verified-host:5432/database
CIRCLES_ADMIN_FRONTEND_ORIGIN=https://admin.example.com
MANUS_PROJECT_ID=the-admin-app-id
MANUS_JWT_SECRET=the-admin-app-signing-secret
```

`CIRCLES_ADMIN_DATABASE_URL` is the only database setting the admin backend consumes. `DATABASE_URL`, MySQL, and starter demo data are ignored. TLS is always certificate-verified. By default the bundled, fingerprint-checked Supabase Root 2021 CA from the reviewed source is used. A different CA requires both an absolute `CIRCLES_ADMIN_CA_PATH` and its lowercase SHA-256 certificate fingerprint in `CIRCLES_ADMIN_CA_SHA256`.

Do not set `CIRCLES_ADMIN_ENFORCEMENT_READY=true` during initial activation. First verify read-only readiness as a real provisioned operator:

```text
GET /api/admin/status
GET /api/admin/readiness
GET /api/admin/session
GET /api/admin/snapshot
```

`/api/admin/status` is public but exposes only `configured`, a safe message, and `enforcementReady`; readiness and all data endpoints require a durable operator session.

## Authentication and request controls

The cookie is named `webdev_app_session`. Each accepted admin JWT has the expected app ID and expiration, a random `jti`, a SHA-256 fingerprint stored in `circles_admin.sessions`, and a maximum lifetime of 12 hours. A Preview bearer is exchanged for a new 12-hour cookie only after database operator authorization. Revoked fingerprints remain rejected until their JWTs expire. Logout revokes every valid bearer/cookie presented and clears the browser cookie.

`POST /api/admin/action` requires all of: a configured exact `Origin`, `Content-Type: application/json`, `x-circles-admin: 1`, and a UUID `x-request-id` header or matching `requestId` body value. The body is the raw shared `AdminAction`, as used by the UI. The request ID is transactionally idempotent per actor. `POST /api/admin/logout` also requires the configured Origin and `x-circles-admin: 1`.

## Enforcement limitation: not automatically effective

Admin actions write desired state only to `circles_admin.entity_state`; they never issue ad-hoc writes to `circles_app` tables. This is intentional because the reviewed Circles schema has no native account suspension, verification, circle pause, or post removal columns. Before `CIRCLES_ADMIN_ENFORCEMENT_READY=true`, the console is read-only and the API rejects new live mutations. With the flag true, entity states are marked **awaiting mobile adapter**; they are still not effective by themselves. Set the flag only after the actual mobile adapter integration has been installed and verified.

To make an action real, a separately authorized mobile API change must use `integration/circles-admin-adapter.ts` and the current mobile authorization/transaction layers. It must preserve owner, self-action, platform-admin, content visibility, and audit rules, then mark `enforced_at` only after success. This delivery does not add that adapter to Circles and must not be represented as mobile enforcement.

Private-circle text is returned only when the operator is both an admin-plane owner/admin **and** their linked `circles_app.users.role` is `admin`. Private media is always rendered as an empty image value; no ciphertext/media decryption is implemented. Direct-message and conversation-message tables are neither queried nor granted to the admin role. Analysts receive no emails, private circles/posts, report records, or audit notes.

## Rollback and verification

Do not drop the schema as a routine rollback: it contains append-only audit and durable session revocations. Disable deployment access/revoke the dedicated login role and unset the secret first. Any destructive schema change needs a separate retention and incident review.

Before declaring activation complete, perform real-account browser checks against the intended origin, confirm that an unprovisioned Manus identity fails, exercise a harmless settings update and its idempotent replay in a non-production rehearsal, verify logout revocation, inspect grants, and complete a mobile-adapter integration test. Those checks remain open for this delivery.

## Rehearsal command

With PostgreSQL 16 tools installed, run `bash scripts/rehearse-admin.sh`. The script uses a new local Unix-socket cluster, applies the reviewed Circles baseline and admin migration/grants, inserts synthetic rows, checks real SQL/permissions and session revocation, then stops/removes the cluster. It never accepts a production DSN. This does not replace a rehearsal against a current disposable copy of the deployed schema.
