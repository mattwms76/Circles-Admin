**Author:** Grok.

# Circles Admin deployment runbook

## Scope and stop conditions

This is a preparation and owner-handoff document, not authorization to deploy, run live SQL, rotate credentials, provision accounts, change providers, or publish. The November 12, 2026 rehearsal uses synthetic users and a disposable loopback PostgreSQL 17 cluster. It does **not** close B18 (live interoperability) or B24 (operational/native parity).

Keep the Expo app and this admin service as separate deployments with separate application identities, signing secrets, database logins and explicitly approved origins. Do not restart app Preview services or change native identifiers as part of an admin rollout. Stop on unexpected metadata, privilege drift, a missing identity link, an unapproved release artifact, or failed readiness. Do not repair live state automatically.

## Container and health contract

The repository `Dockerfile` has build-dependency, production-dependency, build and runtime stages. Every stage pins `node:22-bookworm-slim` to digest `sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d`. Build stages activate pnpm 12.26.0 and use frozen-lockfile installs; the runtime copies production dependencies and built `dist` only. It starts `node dist/index.js` as non-root **UID:GID 10001:10001**. `NODE_ENV=production` and `PORT=3000` are defaults; the container exposes 3000. These are source facts, not evidence of a built, signed or deployed image.

| Probe                      | Meaning and deployment use                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`          | Process liveness. The Docker HEALTHCHECK uses this endpoint on loopback and the configured `PORT`, every 30 seconds with a 5-second timeout, 15-second start period and three retries. It does not certify database readiness.                                                                                                                                                          |
| `GET /api/ready`           | Public, no-store **bounded connectivity check**: validated dedicated configuration and `SELECT 1`, with a default one-second probe deadline, single-flight and a 2.5-second cache. Returns 200/`{ready:true}` or 503/`{ready:false}`. It does not certify schema, grants, account linkage, MFA, native authority or app deployment parity. Review gateway readiness routing separately. |
| `GET /api/admin/readiness` | Authenticated stronger **source metadata/read/native capability check**, including role/function/security boundaries. Inspect `ready` and `sourceWritesReady` and the issue list, not just top-level HTTP status. A successful synthetic or live metadata check still does not prove rendered browser/native journeys, real provider MFA, or owner-approved feature activation.         |

## Protected configuration and separate principals

An owner must approve the admin's separate canonical **HTTPS origin**, certificate/termination and proxy routing. Configure `CIRCLES_ADMIN_FRONTEND_ORIGIN` as that exact origin (no path, query or hash); additional origins, if needed, require an explicit allowlist review. Do not reflect Host/forwarded headers into the allowlist. `CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN`, if explicitly approved for HSTS, must match an allowed HTTPS origin; it does not provision a certificate, redirect or gateway. Loopback HTTP is for isolated local tests only.

Use protected secret management, never committed `.env` files or command/log output, for the actual deployment values:

- **Admin database:** `CIRCLES_ADMIN_DATABASE_URL` must authenticate as the dedicated `circles_admin_runtime` login (or the supported project-qualified pooler form), with its own reviewed password and certificate-verified TLS. Never use the app login/runtime, schema-owner/postgres login, or a Supabase service-role/secret API key. The runtime role must retain its sealed non-superuser, non-inheriting, no-create/no-bypass-RLS posture and approved membership graph. Do not add broad grants to make readiness green.
- **App database:** keep the app DSN and its secret entirely separate from the admin DSN. App migration `0017_circles_dedicated_app_login.sql` creates `circles_app_login` as **NOLOGIN**, with an explicit non-inheriting SET ROLE path to `circles_app_runtime`. It neither supplies a password nor activates the app login. Any password provisioning, LOGIN activation, consumer inventory, app credential replacement and rollback require an **explicit owner-approved credential cutover**. Applying migration source is not proof that cutover happened. Do not replay 0017 or silently replace the app's current working connection.
- **Admin authentication:** keep the admin `CIRCLES_ADMIN_APP_ID`, signing secret and OAuth settings distinct from the app's. The optional Supabase sign-in requires the reviewed project URL and a public publishable/allowed anon key, **never** a `sb_secret_` or service-role key. Real account access, TOTP enrollment and subject mapping remain owner gates.
- **TLS:** the admin connection uses the bundled fingerprint-verified CA by default. A custom CA requires both `CIRCLES_ADMIN_CA_PATH` and the reviewed `CIRCLES_ADMIN_CA_SHA256`. Do not disable certificate verification.

`DATABASE_URL` is not the panel's dedicated connection setting. Neither API keys nor the flag `CIRCLES_ADMIN_ENFORCEMENT_READY` substitute for a database identity, authorization, installed SQL, or deployment verification.

## SQL history and the coordinated release gate

**The historical base admin installer must NEVER be rerun live.** Its installation receipt records SHA-256:

```text
db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
```

Baseline `87a2ac8` checks in `integration/circles-admin-security-install.sql` with SHA-256 `78bb368e9982ea408abd7e7410f26ec7d12353afacb5219585ff70b718d76f6a`, not the historical approved hash above. Remediation preserves those baseline bytes and pins them for synthetic testing only. Reconcile that discrepancy with the owner before release; old approval does not apply to current bytes. Do not regenerate, amend or replay the installer, its constituent migrations or app migrations 0000–0027 to repair drift. Use an independently reviewed additive successor if required. Historical receipts are not fresh catalog proof.

The prepared **004 native-application-binding successor** is a different artifact from the optional `drizzle/migrations/0004_admin_review_handoffs.sql`. It is `integration/prepared-security-20261027/004_native_application_binding.sql`, currently SHA-256:

```text
8ceed766315fdd281239c2953751e158d304dce6e02fa96643eb96523e863793
```

Prepared 004 changes native/read/replay signatures to bind them to the server-derived application identity and removes old unbound overloads. It requires **exact owner approval of the SQL bytes and coordinated application source**, a release window, fresh authorized bounded metadata review, a reviewed recovery plan and a release owner. New source intentionally fails closed against the old unbound native catalog. Do not deploy it as write-ready independently, treat rehearsal installation as a live receipt, or automatically apply SQL during startup.

Optional handoff storage and the restricted five-key feature reader/grants have their own history and approvals. Confirm their actual state only through separately authorized bounded metadata checks; do not install/regrant them just because the rehearsal includes them. Production rows, grants, schedules, providers and keys remain unchanged by this task.

The source-derived current-schema successor supports the exact app `390ac0f` migration contract (11 validated constraints from 0016, two liveChat indexes from 0024, and the two inbox transaction columns from 0026), while preserving the immutable October contract. Partial or malformed metadata still fails closed. Recognizing these columns does not expose protected messages/conversations or inbox transaction values.

## First owner and Auth subject mapping

Owner provisioning is not “first login becomes admin.” After the owner confirms no historical owner exists, the approved **schema-owner login**, not a runtime/API/service-role identity, may invoke `circles_admin.provision_initial_owner(uuid,text,text,text)` **once**, with an intentionally approved operator UUID, display name, email and an existing source `circles_app.users."openId"` (1–64 characters). The routine creates no source user, performs no source role promotion and rejects any subsequent bootstrap, including after an owner is revoked. Existing owner identity is immutable. If an owner already exists, stop and follow the separately approved recovery procedure; do not call bootstrap again or fall back to raw runtime INSERTs.

Link the approved real Supabase Auth subject UUID to that approved operator through owner-controlled `circles_admin.auth_subjects` administration only. The subject-to-operator mapping is **owner-only**, not a login or runtime self-service action. Never infer this mapping from email, fabricate a provider account, or promote a source user for convenience. A console role does not create circle owner/moderator or platform-admin authority.

The owner must arrange real Supabase **TOTP enrollment and challenge/verification** and prove the resulting AAL2 provider session is accepted. Also test rejection of password-only/AAL1, unknown/unlinked/revoked subjects, invalid MFA and expired sessions, plus durable logout/revocation. The local synthetic password/TOTP/JWT provider exercises transport and the actual admin session exchange; it is **not** a real Supabase enrollment, provider configuration or MFA certification.

## Feature edits

The five feature keys and `reportThreshold` are stored in `circles_admin.settings` and read by the app through the installed readers. A missing or malformed feature reader fails closed: the app returns `SERVICE_UNAVAILABLE` and does not restore a permissive default. A missing or malformed threshold reader leaves the review flag unset.

The admin writes a feature key only when `CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED=true`, the reviewed receipt matches the deployed hashes, `read_mobile_feature_settings_v2` matches its contract, source parity is exact, and step-up succeeds. Otherwise the write returns HTTP **409** with `Feature setting updates are unavailable until external integration is verified` and changes neither settings nor audit. `CIRCLES_ADMIN_ENFORCEMENT_READY` does not unlock these keys. The app applies the stored values only when `CIRCLES_PLATFORM_SETTINGS_ENABLED=true`.

The admin writes `reportThreshold` only when the threshold reader is ready, `native_assert_report_threshold_authority` accepts the operator, source parity is exact, and step-up succeeds. Otherwise the write returns HTTP **409**. When the app can read an integer from 1 to 100, an open report count at or above that number requires review.

### Supported settings contract

This table is authoritative for the current `settings.update` service; README and activation guidance link here. All supported edits still require current role/session, request validation and immutable auditing. Unsupported changes write **neither settings nor audit rows**. An unchanged locked value may accompany a supported branding-only payload, but is not an enablement operation.

| Keys                                                                                                   | Current live behavior                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appName`, `supportEmail`, `description`                                                               | Supported branding/contact/description changes with existing authorization and validation. No mobile feature enforcement implied.                                                                                                                        |
| `registrationsOpen`, `circleCreationEnabled`, `liveStreamingEnabled`, `maintenanceMode`, `maxUploadMb` | Written when the feature-settings receipt, exact v2 reader, exact source readiness, and step-up all pass. Otherwise HTTP 409. The app applies them when `CIRCLES_PLATFORM_SETTINGS_ENABLED=true` and fails closed if the reader is missing or malformed. |
| `reportThreshold`                                                                                      | Written when the threshold reader, threshold authority, exact source readiness, and step-up all pass. Otherwise HTTP 409. The app requires review when an open report count reaches a valid threshold.                                                   |
| Unknown settings / guessed source status fields                                                        | Not supported; request validation rejects them.                                                                                                                                                                                                          |

The approved drill attempts to disable `circleCreationEnabled` without the reviewed receipt and asserts the precise 409, so a missing receipt still changes neither admin settings nor what the app does. With the receipt, exact source readiness, and step-up, the same key is stored and the app applies it when `CIRCLES_PLATFORM_SETTINGS_ENABLED=true`.

## Release checklist for the owner

1. Approve the exact source/image and separate HTTPS origin, preserve distinct app/admin identities and secrets, and record the release window and responsible operator. Review image provenance and actual container startup/non-root/port behavior; the local Node build is not a container deployment test.
2. Review installation receipts and reconcile the historical/current installer hash discrepancy without replaying the base installer. Approve prepared 004's exact source/SQL release and any separately needed optional installation. Run explicit current app-bound fixture proof and `check:db` as in [ordered activation](production-activation.md#ordered-activation). For removal hold, also approve a source-derived schema successor and API replay contract: the current captured schema excludes its two required tables and correctly refuses that installation. Keep native writes fail-closed until the coordinated release is actually verified.
3. Confirm the dedicated admin runtime secret and sealed privileges. Plan the app's 0017 credential cutover separately if still needed. Never share DSNs or use owner/service-role credentials in either runtime.
4. Confirm the existing source-linked owner and owner-controlled Auth subject mapping, real Supabase TOTP/AAL2 and negative authentication cases. Do not create production fixture accounts or rows merely to reproduce this local drill.
5. Verify the deployed origin, TLS, cookie/CSRF headers, liveness, bounded readiness and authenticated metadata readiness. Native mutations require JSON, the exact allowed Origin, `x-circles-admin: 1` and a UUID `x-request-id`, plus fresh exact-resource authority. A harmless real-account journey still needs explicit approval; native moderation removal is irreversible until the prepared removal-hold artifact is applied (afterwards it starts a 90-day hold that ends in permanent deletion) and must not be used as a casual smoke test.
6. Execute the approved real-account browser and iOS/Android device/build journeys across app and panel, including scope denials, current feed/moderation behavior, retry and logout. Retain evidence and unresolved provider/media/storage/Google-later or other capability limits rather than relabeling mocks or JavaScript exports as operational 100% parity.
7. Set `CIRCLES_PLATFORM_SETTINGS_ENABLED=true` on the app and `CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED=true` plus the reviewed receipt on the admin only after the deployed hashes match. Leave both unset until then: a missing receipt still returns HTTP 409, and a missing feature reader fails closed. Close B18/B24 only to the extent the exact approved live/native acceptance criteria are actually observed. No push, publication, provider activation or production change is performed by this preparation.

## Local evidence and recovery posture

The [removal-hold PostgreSQL17 rehearsal](database-removal-hold-rehearsal.md) accepts no DSN, starts only a new privately owned Unix-socket cluster and executes exact existing install/rollback bytes as an owner-shaped principal. Its sealed runtime role exercises actual lifecycle SQL. It separately tests current app-bound source on the base catalog and current-source refusal of the unapproved extended schema; passing SQL behavior is not API/provider/mobile activation. The dedicated CI job is configured, not evidence of external execution or branch protection.

The explicit opt-in runner is `integration/run-shared-db-drill.py`, with safety-only tests in `integration/test-shared-db-drill.py`. It accepts a clean pinned app checkout and a new output path, refuses DSN/URL inputs and inherited database/provider settings, and owns a fresh loopback PostgreSQL 17 cluster and random non-Preview ports. Child environments are allowlisted, no `.env` is read, and all fixture services and the cluster are stopped/deleted. The app seam replaces only the provider-pinned PostgreSQL connection factory; actual SDK durable authentication, API routers/services and SQL execute. The admin uses its actual built server with a local-only synthetic provider transport. Run it only with credentials stripped, the explicit `CIRCLES_ADMIN_LOCAL_INTEROP=1` opt-in, and synthetic data.

For a failed future approved release, stop routing traffic or revoke only the separately approved dedicated login/secret under owner control, preserve immutable audit/revocation history, and follow the reviewed release recovery plan. Do not drop `circles_admin`, rewind applied migrations, reset live accounts or reinstall the base bundle as a rollback.

Source references: `Dockerfile`, `.env.example`, `server/admin/config.ts`, `server/admin/deployment-readiness.ts`, `server/admin/routes.ts`, `server/admin/service.ts`, `docs/phase01/DB-BOUNDARY-01.md`, `docs/security-remediation-20261027.md`, and the immutable/prepared SQL artifacts named above. This runbook records source contracts and historical boundaries, not fresh production observations.
