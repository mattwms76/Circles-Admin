# Mobile feature settings: prepared-only contract

**Catalog status (27 October 2026):** `circles_admin.read_mobile_feature_settings()` is installed and returns the five keys below. Admin edits of those keys are rejected unconditionally (the former `CIRCLES_ADMIN_ENFORCEMENT_READY` flag was removed in the 2026-11-19 audit fixes). The app calls the function only when `CIRCLES_PLATFORM_SETTINGS_ENABLED=true`. `reportThreshold` is not returned or enforced.

The Circles mobile task and standalone admin task agreed this contract on 24 October 2026. The panel remains separate. This is not permission to provision production grants, enable either application, or introduce global app administration.

`circles_admin.read_mobile_feature_settings()` returns JSON containing **exactly** `registrationsOpen`, `circleCreationEnabled`, `liveStreamingEnabled`, `maintenanceMode` (booleans), and `maxUploadMb` (integer 1–20). It returns no report threshold, branding, support email, operator role, personal data or provider identity.

The function is fixed SECURITY DEFINER with a locked search path. The separately prepared SQL grants only qualified-function schema USAGE and EXECUTE to the existing **server-only** `circles_app_runtime`; it grants no direct administrator-table read or write. Neither a mobile/browser bundle nor Supabase `anon`/`authenticated` obtains admin DSN, schema access, table privileges or function execution. Provisioning the optional SQL is separate from the admin-auth security bundle.

The base administrator migration seeds the singleton settings row. The reader validates its JSON and takes `FOR SHARE` on this row in the caller’s transaction. Guarded mobile mutations acquire that lock **before** their source-row locks, so a settings toggle serializes against in-flight guarded work. Reads inside mutations are uncached. Advisory UI/status reads do not establish enforcement.

The mobile deployment prepares `CIRCLES_PLATFORM_SETTINGS_ENABLED=false` by default. Inactive mode preserves current behavior and reports `integration inactive`, `feature_readiness=false`, `settings=null`. Once separately approved and opted in, missing, malformed or unavailable reader output must fail closed for guarded mutations with sanitized `SERVICE_UNAVAILABLE`; it must not silently restore permissive defaults.

Registration guards only the first-user INSERT. Existing-user login remains available. Creation guards run inside `createCircle` and `live.create`; existing streams are unaffected. The upload guard runs before storage. Maintenance is root maintenance presentation only, not invented blanket/destructive traffic suspension.

Live panel feature edits remain disabled and rejected until both reader provisioning and opted-in mobile deployment have been explicitly approved and verified ready. The older generic mobile-enforcement flag does not unlock these controls. Branding/control-plane metadata remains separately editable. `reportThreshold` is retained for compatibility but disabled and unimplemented; there is no approved automatic moderation behavior tied to it.

The prepared migration is `integration/circles-mobile-feature-reader.sql`. Its offline shared-lock/privilege tests are `scripts/rehearse-feature-reader.ts`, run only when `REHEARSE_FEATURE_READER=1` in the disposable PostgreSQL rehearsal. No app-global moderation, storage permission rewrite, user promotion or production activation is implied.

## Accepted mobile consumer evidence — 24 October 2026

The coordinating Circles app task `h8FkA94wGqT5j3lFnFB1M8` reported its accepted source at 11:53 BST. This evidence is supplied by that task and was not independently rerun in the admin sandbox:

| Item                               | Reported evidence                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Canonical mobile source            | `a58e83d4a390343a397a6a309374292f9e972941`                                                                                            |
| GitHub mobile source               | `dfe7f25e99b06bf91c8620a6d6d8244d8bdbca0b`                                                                                            |
| Source tree                        | `6af896b30a548dc5535a1c2daa250a1a24b9f420`                                                                                            |
| App checks                         | 557 unit tests in 111 files; strict unused-TypeScript checks, zero-warning lint, formatting, audit, environment and API checks passed |
| Isolated PostgreSQL 17 HTTP suites | Home 8, Activity 12, Moderation 7 passed                                                                                              |
| Exact-source CI                    | Run `40087349213`: all four jobs, including three isolated suites and iOS/Android/web JavaScript exports passed                       |
| Container CI                       | Run `40087349199` passed                                                                                                              |
| Reported runtime state             | Ports 3000/8081 ready; database readiness true; platform integration explicitly inactive, `feature_readiness=false`, `settings=null`  |

The app reports prepared consumer parity with the reader SQL at admin source `3839f3850b115eb9da4792ede309c7e4b944b5e4`. Maintenance remains nonblocking presentation only. Per-OpenID advisory transaction serialization runs before existence/registration-reader checks; existing identities do not unnecessarily depend on an unavailable registration reader. Source lease/circle ordering and shared-settings locking boundaries remain preserved.

This source/CI evidence does **not** approve installation, grant provisioning, production records changes, feature opt-in, publication or native-device claims. The admin panel's five live feature controls remain disabled and server-rejected. The RLS/security installation request and optional reader/app activation remain separate owner decisions. Subsequent app documentation-only commits do not change the pinned accepted source recorded here.
