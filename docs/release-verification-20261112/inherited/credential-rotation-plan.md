# Circles credential rotation plan

Prioritize containment of the exposed PostgreSQL owner password and Supabase Management personal access token for project `vvclcsqletcxzoaayqzq`. Matt or an explicitly authorized custodian must approve and execute the changes. This is a draft plan: no credential rotation, secret-value inspection, provider/account change or purchase was performed in preparing it.

Approved source `61f71b239f1bbe54f89c59af82d725fc5fa1b990` was pushed to `fix/admin-security-outstanding` on 12 November 2026, and [hosted security run 43179916490](https://github.com/mattwms76/Circles-Admin/actions/runs/43179916490) passed. Nothing was deployed. Rotation must not wait for publication. The 11 November installation report records auth-intent and authority metadata readiness, with optional Home readiness false. These are not real-account or deployment acceptance.

## Prerequisites and approval boundaries

Name the owner, execution custodian and consumer operators. Approve a maintenance window, maximum PAT-overlap deadline, acceptable outage and recovery authority. Confirm an existing owner-authorized Dashboard path independent of the exposed PAT. Do not create/promote accounts, expand privileges, change providers or buy connectivity/backup features to unblock this work. Unresolved access requires a separate decision.

Inventory consumers by operator attestation and approved non-secret configuration metadata, not by printing variables. Include direct PostgreSQL connections, shared/dedicated poolers, application-side pools, mobile backends, workers, scheduled jobs, migrations, backup/BI tools, CI, CLI profiles, Management API clients and MCP connectors. Record credential type, owner, secret-store reference, endpoint/mode, permissions, reload mechanism and operator acknowledgement. Unknown consumers remain unknown; “no admin deployment” does not mean “no password consumers.”

For each connector, distinguish PAT, OAuth authorization and database-password access. API clients, CLI saved credentials, environment overrides and MCP stores may hold different tokens. Confirm identity using non-secret token metadata and custodian attestation; never revoke a token merely because its label looks familiar. Supabase documents that `SUPABASE_ACCESS_TOKEN` overrides the CLI's saved token, while database-password commands are not constrained by PAT scopes.[1]

Use the existing protected secret manager with restricted access, encrypted storage and version auditing. Generate independent high-entropy passwords and copy replacement PATs directly there. Store the owner credential only for authorized maintenance, the PAT only in approved tooling stores, and the dedicated runtime DSN only in the hosting secret `CIRCLES_ADMIN_DATABASE_URL`. Never use chat, source, artifacts, shell arguments/history, SQL Editor history or diagnostic dumps. Supabase warns that password SQL can leak through failures and statistics despite normal-log masking; prefer Dashboard password reset.[2]

## Owner-password sequence

1. **Prepare consumers and recovery.** Confirm the exposed login is the project `postgres` owner before resetting it; a custom owner-role password requires a separately approved procedure. Stage secret references and reload instructions without activating an untested value. Stop or drain password-dependent clients and retrying jobs at the approved window. Record existing recovery access and backup availability without exporting customer data; a credential reset does not itself require restoring the database.

2. **Reset once.** The authorized custodian resets the project database password through **Database > Settings** and stores the new value securely.[3] Update every confirmed owner-password consumer and correctly encode connection-string passwords. Copy actual endpoint values rather than guessing pooler hosts or usernames.[4] Keep owner access temporary: migration/maintenance privilege is not application-runtime privilege.

3. **Validate fresh connections.** Use a new, certificate-verified connection and bounded `SELECT 1 LIMIT 1`; separately test every inventoried pooler mode. Record only success booleans. Supabase explains that `sslmode=require` encrypts without verifying the server; use `verify-full` with the trusted root certificate, or the driver's equivalent hostname/certificate verification.[4] If direct IPv6 is unavailable, record that diagnostic limitation; do not buy an add-on or weaken TLS.

4. **Handle pools deliberately.** Shared Supavisor can briefly reject the correct new password while cached credentials refresh. Verify direct access where reachable, then retry the pooler with bounded backoff; avoid rapid repeated rotations.[5] Old-password clients can trigger an origin-IP circuit breaker for up to two minutes, extended by continued invalid attempts. Stop those clients, fix their secret references and resume after the lockout.[6] A password change is not proof that all established or pooled sessions were killed. Drain/recycle application pools; any targeted database-session termination requires separate owner approval and must not indiscriminately kill unrelated/system sessions.

5. **Resume incrementally.** Restart acknowledged consumers and observe reconnection/error booleans through the agreed window, including scheduled jobs. For the future admin, freshly verify `circles_admin_runtime` identity, restricted grants/memberships and approved metadata readiness. Its historical password report is not current proof. Preserve the bundled fingerprint-checked Supabase CA configuration. Never substitute owner, mobile-runtime or service-role credentials. Any dedicated-role provisioning/password change is a separate approved action, not implied by this reset.

## Management-PAT sequence

1. **Confirm ownership and dependencies.** Identify the exact exposed token's issuer, dashboard token record, scope, expiry and dependent stores. Agree the shortest practical overlap deadline. This stream can precede the database window when ready; the owner-password reset should use the independent Dashboard path, not require a replacement PAT with write privileges.

2. **Create and protect the replacement.** The token owner creates a PAT scoped only to `vvclcsqletcxzoaayqzq`, initially with **Project Settings: Read** and a short, owner-approved expiry. This permits project details and services health; tokens cannot exceed the issuer's authority.[1] Approve additional consumer-specific permissions only where necessary. Prefer separate narrowly scoped tokens for distinct workflows. No billing, organization administration, secret-key reads or SQL write scope is justified by health validation. Tokens are shown only at creation and their access cannot later be edited.[7]

3. **Switch and prove authorized health.** Operators update each confirmed store and explicitly reload/reconnect its client; do not assume automatic refresh. Over HTTPS, the custodian checks only `GET /v1/projects/vvclcsqletcxzoaayqzq` and `GET /v1/projects/vvclcsqletcxzoaayqzq/health`, supplying the health endpoint's required documented `services` parameter.[1] [8] Keep raw bodies private and discard them after boolean reduction. Do not list organizations/projects, fetch API keys, run SQL or inspect customer rows. A successful project-only check proves that path, not every connector's credential replacement.

4. **Revoke precisely and recheck.** After required acknowledgements and replacement checks, the token owner deletes the exact exposed PAT in account token settings. Existing PATs continue until expiry or deletion; creating another token does not revoke them.[7] Record deletion confirmation and repeat replacement health checks. If approved, use an existing protected old-token handle for one rejection check without logging it; record `oldPatRejected` only for an authentication rejection, not an unrelated permission/network failure. The generic `/v1/oauth/revoke` endpoint revokes OAuth authorization, not a PAT.[9] Other independent tokens/authorizations require their own decisions.

## Evidence, downtime and recovery

Record timestamps and boolean outcomes such as `consumerInventoryComplete`, `ownerResetConfirmed`, `freshOwnerConnectionOk`, `inventoriedPoolersOk`, `runtimeRoleRestricted`, `runtimeTlsVerified`, `replacementProjectMatch`, `replacementHealthOk`, `allDependentStoresAcknowledged` and `oldPatDeleted`. Mark untested gates `unknown`, not successful. Preserve known `homeReadReady=false`; liveness or coarse readiness does not prove admin authorization.

Expect owner-password consumers to suffer reconnect failures or planned downtime. PAT clients may fail when their old token is revoked. Neither rotation automatically revokes application/operator sessions; runtime/provider/logout acceptance remains separate. PAT replacement does not rotate PostgreSQL passwords, API keys or JWT signing keys.[1] [4]

Recovery must never restore either exposed credential. Keep affected consumers stopped while correcting endpoints, encoding, secret versions or TLS. Use the new password, or another freshly generated password only if necessary and approved. For PAT failures, correct least-privilege scope through another replacement; do not resurrect the old token or silently broaden access. Missed overlap deadlines require an explicit owner containment-versus-outage decision. Project restarts, session termination, backup restores and external contact need separate approval.

## Completion checklist

- [ ] Owner approvals, consumer inventory and unresolved dependency decisions are recorded.
- [ ] Password reset and acknowledged fresh direct/pooler connections are confirmed; stale clients are stopped or recycled.
- [ ] Replacement PAT checks pass, dependent stores acknowledge cutover, and the exact exposed PAT is deleted.
- [ ] Replacement secrets exist only in approved destinations; exposed versions cannot be reactivated.
- [ ] Evidence contains no secrets/customer data; runtime and deployment gates remain accurately marked open until separately verified.

## References

[1]: https://supabase.com/docs/guides/platform/personal-access-tokens "Personal Access Tokens"
[2]: https://supabase.com/kb/troubleshooting/provisioning-credentials-without-log-exposure "Provisioning Postgres role credentials without exposing them in logs"
[3]: https://supabase.com/kb/troubleshooting/how-do-i-reset-my-supabase-database-password-oTs5sB "Resetting the Supabase database password"
[4]: https://supabase.com/docs/guides/database/connecting-to-postgres "Connect to your database"
[5]: https://supabase.com/kb/troubleshooting/supavisor-error-password-authentication-failed-after-password-rotation "Supavisor password authentication failures after rotation"
[6]: https://supabase.com/kb/troubleshooting/supavisor-error-circuit-breaker-open-after-password-rotation-0fdb72 "Supavisor circuit breaker after password rotation"
[7]: https://supabase.com/changelog/scoped-personal-access-tokens-ga "Scoped personal access tokens generally available"
[8]: https://supabase.com/docs/reference/api/v1-get-services-health "Get project services health"
[9]: https://supabase.com/docs/reference/api/v1-revoke-token "Revoke OAuth app authorization and corresponding tokens"
