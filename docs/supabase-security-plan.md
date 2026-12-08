**Author:** Grok.

# Supabase administrator security update

Preserve the selected `circles_app` mobile model and its current Circles Admin/integer identities. Live metadata on 24 October confirms RLS enabled for all 27 tables, with policies scoped to `circles_app_runtime`. Do not replace mobile runtime policies, merge the alternate UUID model, promote a user automatically or expose raw private fields.

Add a Supabase email/password + TOTP sign-in option using only the project's public publishable key. Existing Circles Admin sign-in remains supported. Client sessions exist in memory only; no localStorage refresh tokens. The server verifies each exchanged Supabase access token online with the exact configured project Auth endpoint and validates issuer, audience, subject, expiry, authenticated role, session ID and `aal2`. Role claims/user metadata/email are not trusted for administrator authorization.

Add separate `circles_admin.auth_subjects` links from an existing Supabase Auth UUID to an existing administrator operator, provisioned only by a database owner. Add `circles_admin.supabase_sessions` bindings from durable admin session fingerprints to the provider session. Links do not alter `operators.open_id` or source user IDs. Issue short-lived existing application cookies only after verified mapping and provider session checks, revalidate current role/status/binding/provider session on reads and at native write boundaries, and retain durable logout revocation. No public signup, automatic email link, or first-login ownership.

Replace old PUBLIC-targeted administrator policies with explicit runtime/native-executor grants and role-targeted policies. New protected links have RLS and no anon/authenticated raw access. Apply explicit restrictive denial for anon/authenticated on the selected source model, preserving existing dedicated backend access. SQL helpers are fixed SECURITY DEFINER functions with locked search paths, narrow dependency permissions and no PUBLIC/anon/authenticated EXECUTE grants; no blanket source CRUD.

## Structure

`server/admin/supabase-auth.ts` owns provider verification/config and session exchange, using the existing SDK durable signer. `server/_core/sdk.ts` exposes a narrow provider-bound session issuance option; REST uses existing actor auth and safe-origin controls. `client/src/admin/SupabaseLogin.tsx` owns memory-only password/MFA form flow and clears transient provider tokens after exchange. `drizzle/migrations/0002_supabase_admin_security.sql` owns links, helpers and role-specific policy hardening after the existing three admin installation scripts. `scripts/rehearse-supabase.ts` extends the local synthetic auth-shaped fixture and real PostgreSQL checks. Existing privacy/native capability contracts remain unchanged except for new session authorization predicates.

Current runtime database credentials and installed administrator schema are absent. Prepare and verify code/SQL first. Applying the exact prepared bundle to Circles Supabase requires explicit production-change approval, and account provisioning requires actual UUID/operator identity supplied/approved by the owner. No production migrations, user creation, auth bans, role provisioning or deployment changes are performed without that scoped approval.

References: https://supabase.com/docs/guides/database/postgres/row-level-security ; https://supabase.com/docs/guides/auth/jwts ; https://supabase.com/docs/guides/auth/auth-mfa . Verified provider guidance requires trusted token validation, rejects mutable user metadata authorization, and explains `aal2` enforcement.
