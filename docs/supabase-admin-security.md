**Author:** Grok.

# Supabase RLS and administrator authentication

> **Historical installation receipt (09:03 UTC, 27 October):** the owner-approved exact base admin SQL bundle was recorded as installed, with eight FORCE-RLS tables and zero live catalog native/runtime issues at that time. Earlier source-only/uninstalled statements below describe the pre-install proof stage. See [the production receipt and intentional RLS deltas](approved-admin-installation-20261027.md).
>
> **Branch-reported later-install history:** a branch reported four child foreign-key indexes, `circles_admin.review_handoffs`, `circles_admin.read_mobile_feature_settings()`, `circles_identity.provider_links`, and a runtime password. It also reported no operator, MFA session, deployment secret, or `reportThreshold` enforcement. These assertions require a fresh owner-authorized catalog/readiness check before they are treated as current state. The current app pin is `db15a9a3531ce3d7c126085b838f9d8607e4ae5c` (85 capabilities, 70 modules, 74 indexes). The 09:03 note is that morning's install receipt.

Runtime-secret setup and verification, first-owner provisioning, approved identity mapping, MFA/provider-session validation, deployment, real-account activation, mobile activation, and CI gates remain open.

The standalone Circles panel supports the selected `circles_app` model only. All 27 source tables already have RLS enabled with dedicated `circles_app_runtime` policies. This update preserves those policies and source identities, rather than replacing the mobile backend’s authorization with a different UUID model.

## Administrator login

Use the Supabase sign-in form in the connection dialog. Existing Circles Admin sign-in remains available. Email/password authentication goes directly to Supabase through its official SDK, followed by authenticator TOTP verification. An account without a verified factor can explicitly choose **Set up authenticator**, scan its private QR code and verify the factor; this is a user-performed account-security change, not an automatic agent enrollment.

There is no sign-up or first-login administrator pathway. Only a database-owner-approved mapping from an existing `auth.users.id` to an existing `circles_admin.operators.id` is accepted. The operator retains its explicitly linked `circles_app.users.openId`; email matching, mutable `user_metadata`, client-chosen roles and alternate `public` model IDs cannot establish authorization.

The browser client uses `persistSession: false`, `autoRefreshToken: false` and `detectSessionInUrl: false`. It does not save refresh tokens or access tokens in browser storage. The server exchanges an access token only after online verification with the exact Circles Auth endpoint and checks issuer, audience, subject, authenticated role, session ID, expiry and `aal2`. The resulting application session uses the existing HttpOnly, Secure, SameSite=None cookie and is bounded by both provider-token expiry and a 30-minute admin limit.

Current administrator role/status is loaded from the protected operator table, not token metadata. A protected provider-session binding is checked during authenticated reads and native write transactions. Revoking the operator/link, banning/deleting the Supabase account, removing the provider session, or expiration rejects continued admin access. Admin logout retains durable revocation even if a provider token has not expired. Signing out here is administrator-session revocation, not a claim to revoke every Supabase login on other devices.

## Database policies

The new migration replaces legacy PUBLIC-targeted policies on the six administrator control-plane tables with policies explicitly scoped to the backend/native roles. Audit/review history remains append-only, and native identity metadata remains lock-only. The new `auth_subjects` and `supabase_sessions` tables enable and force RLS and expose no raw role/binding data to `anon` or `authenticated`.

Restrictive denial policies on the 27 selected source tables prevent the Supabase `anon`/`authenticated` Data API roles from using these backend-owned tables, even if an accidental permissive policy/grant is added. The dedicated mobile/backend roles keep their existing policies. The admin browser does not get source CRUD just because its user is signed in; it uses the server’s privacy-allowlisted reads and named audited operations.

Fixed auth helper functions use SECURITY DEFINER with locked, fully qualified object names and explicit EXECUTE permissions. The live `postgres` installer already has auth-schema usage but cannot grant it onward, so auth-check helpers are intentionally created under that trusted installer rather than making an executor inherit the broad `authenticated` or `service_role` role. No service-role key or Supabase JWT signing secret is needed by the panel.

## Owner-provisioned account link

After the administrator installation and this security migration, an owner reviews an existing Supabase Auth UUID and existing operator UUID. The operator must already be intentionally linked to a real source mobile user. Use a parameterized owner-only provisioning statement, substituting reviewed IDs privately:

```sql
INSERT INTO circles_admin.auth_subjects (auth_user_id, operator_id, status)
VALUES (:approved_auth_user_uuid, :approved_operator_uuid, 'active');
```

The statement is a template, not executable production provisioning in this task. Do not create fake account IDs, automatically invite an owner, or match by an unverified email. Role assignment stays in the existing operator provisioning process. Revocation is an owner-approved `status='revoked'` update to the link or operator; changing roles does not require stale token claims to refresh.

## Runtime configuration

Set deployment configuration using protected inputs:

```text
CIRCLES_ADMIN_DATABASE_URL=<dedicated restricted PostgreSQL connection>
CIRCLES_ADMIN_FRONTEND_ORIGIN=<exact approved HTTPS frontend origin>
CIRCLES_ADMIN_SUPABASE_URL=https://vvclcsqletcxzoaayqzq.supabase.co
CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY=<enabled public publishable key>
```

The publishable key is browser-safe, not a database password. Do not substitute `sb_secret_`, a legacy `service_role` JWT, or any owner credential. GET `/api/admin/supabase/config` only supplies public configuration; it is not evidence that an account is provisioned or that a live session worked.

## Activation order

Review and rehearse the exact scripts first. The base/control-plane installation is recorded by the historical receipt; the later branch reports are not current-catalog proof. The existing base/control-plane and native installation scripts remain the documented prerequisites for a newly approved installation:

```sh
python3 scripts/build-security-bundle.py
psql "$OWNER_DSN" -v ON_ERROR_STOP=1 -f integration/circles-admin-security-install.sql
```

These commands are documentation only. Review the exact regenerated bundle hash and obtain new production-change approval before executing it. Split source scripts are disposable-rehearsal inputs, not the production installation path. The bundle includes the additive executor sealing check and must reject unsafe retained memberships, role attributes or function grants atomically. The application does not auto-migrate. Runtime secrets, first-owner and identity mapping, actual MFA, deployment, real-account and mobile activation, browser cookies, authenticated provider checks, and CI gates remain open. This preparation changes no alternate model, storage, mobile secret or real user role.

## References

[1]: https://supabase.com/docs/guides/database/postgres/row-level-security "Supabase RLS policies and trust boundaries"
[2]: https://supabase.com/docs/guides/auth/jwts "Supabase JWT verification"
[3]: https://supabase.com/docs/guides/auth/auth-mfa/totp "Supabase authenticator enrollment and verification"

Supabase’s guidance warns against mutable user-metadata authorization and distinguishes permissive from restrictive policies [1]. Online Auth verification supports both shared-secret and asymmetric provider tokens without exporting signing secrets [2]. TOTP requires enrollment plus challenge/verification, and `aal2` enforcement belongs on the server as well as the UI [3].

### Authentication compatibility and revocation scope

Supabase MFA is mandatory for **Supabase-bound** admin sessions. Existing Circles Admin sign-in remains a separate authorized method with its existing lifetime; this update does not claim an all-provider MFA mandate. Revoking a Supabase subject/provider session ends provider-bound admin access, not an unrelated Circles Admin login. To remove all panel access, revoke the operator and its durable sessions through the approved administrator workflow. The auth-subject foreign key uses `ON DELETE CASCADE`, so the mapping does not block deletion of a managed Supabase Auth account; retained session/audit evidence cannot downgrade itself into a operator session.

### Reviewed deployment bundle

`integration/circles-admin-security-install.sql` combines prerequisite/security scripts and the additive native-executor sealing guard in one outer transaction. `scripts/build-security-bundle.py` produces it and `docs/supabase-security-bundle.json` records the exact source and bundle hashes. The bundle installs administrator structures and policies, but provisions **no real account, source role promotion or database password**. The optional five-key reader is deliberately excluded; its separate installation is branch-reported history and requires the fresh owner-authorized check.
