# Mobile feature settings: prepared-only contract

The Circles mobile task and standalone admin task agreed this contract on 24 October 2026. The panel remains separate. This is not permission to provision production grants, enable either application, or introduce global app administration.

`circles_admin.read_mobile_feature_settings()` returns JSON containing **exactly** `registrationsOpen`, `circleCreationEnabled`, `liveStreamingEnabled`, `maintenanceMode` (booleans), and `maxUploadMb` (integer 1–20). It returns no report threshold, branding, support email, operator role, personal data or provider identity.

The function is fixed SECURITY DEFINER with a locked search path. The separately prepared SQL grants only qualified-function schema USAGE and EXECUTE to the existing **server-only** `circles_app_runtime`; it grants no direct administrator-table read or write. Neither a mobile/browser bundle nor Supabase `anon`/`authenticated` obtains admin DSN, schema access, table privileges or function execution. Provisioning the optional SQL is separate from the admin-auth security bundle.

The base administrator migration seeds the singleton settings row. The reader validates its JSON and takes `FOR SHARE` on this row in the caller’s transaction. Guarded mobile mutations acquire that lock **before** their source-row locks, so a settings toggle serializes against in-flight guarded work. Reads inside mutations are uncached. Advisory UI/status reads do not establish enforcement.

The mobile deployment prepares `CIRCLES_PLATFORM_SETTINGS_ENABLED=false` by default. Inactive mode preserves current behavior and reports `integration inactive`, `feature_readiness=false`, `settings=null`. Once separately approved and opted in, missing, malformed or unavailable reader output must fail closed for guarded mutations with sanitized `SERVICE_UNAVAILABLE`; it must not silently restore permissive defaults.

Registration guards only the first-user INSERT. Existing-user login remains available. Creation guards run inside `createCircle` and `live.create`; existing streams are unaffected. The upload guard runs before storage. Maintenance is root maintenance presentation only, not invented blanket/destructive traffic suspension.

Live panel feature edits remain disabled and rejected until both reader provisioning and opted-in mobile deployment have been explicitly approved and verified ready. The older generic mobile-enforcement flag does not unlock these controls. Branding/control-plane metadata remains separately editable. `reportThreshold` is retained for compatibility but disabled and unimplemented; there is no approved automatic moderation behavior tied to it.

The prepared migration is `integration/circles-mobile-feature-reader.sql`. Its offline shared-lock/privilege tests are `scripts/rehearse-feature-reader.ts`, run only when `REHEARSE_FEATURE_READER=1` in the disposable PostgreSQL rehearsal. No app-global moderation, storage permission rewrite, user promotion or production activation is implied.
