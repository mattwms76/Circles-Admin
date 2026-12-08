**Author:** Grok.

# Approved Supabase administrator installation — 27 October 2026

## Receipt

The owner approved **this exact SQL installation only** at `2026-10-27T09:02:24Z`. It was submitted once to Supabase project **`vvclcsqletcxzoaayqzq` (Circles)** and returned `success:true`.

| Item                | Verified value                                                     |
| ------------------- | ------------------------------------------------------------------ |
| Migration version   | `20261027090357`                                                   |
| Migration name      | `circles_admin_security_db5ba7c69e8b_20261027`                     |
| Approved SQL        | `integration/circles-admin-security-install.sql`                   |
| Approved SHA-256    | `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5` |
| Exact payload size  | 123,404 bytes                                                      |
| Installer           | `postgres`, non-superuser, CREATEROLE and BYPASSRLS                |
| Supabase PostgreSQL | 17.11                                                              |
| Installation method | Single approved atomic bundle, through `apply_migration`           |

The named version was independently confirmed in Supabase migration history. The approved source file remains byte-identical. No altered payload, repeat installation or unapproved migration was executed.

## Installed and verified

There are now **eight private `circles_admin` tables**, all owned by `postgres`, with both ENABLE and FORCE RLS:

`operators`, `sessions`, `audit`, `settings`, `entity_state`, `report_reviews`, `auth_subjects`, `supabase_sessions`.

The SQL supplies approved administrator-local default settings, not sample application/account fixtures. Legacy entity/report storage is retained for history; retired HTTP/source operations remain disabled.

- `circles_admin_runtime`: LOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS. No password was configured or rotated in this task.
- `circles_admin_native_executor`: NOLOGIN with all the same restricted authority flags. It has no outgoing role membership; runtime cannot assume it.
- Each new role has only the valid schema-owner creator ADMIN edge, with SET and INHERIT false. API clients cannot assume the runtime.
- `anon`, `authenticated` and `service_role` have no admin schema USAGE/CREATE, table grants or privileged-routine EXECUTE. The existing ordinary app runtime has no admin schema access or administrator provisioning grant.
- Eight source-changing native operation entrypoints plus reviewed read/replay/session-authority helpers have fixed explicit search paths and approved owners. Internal audit/actor helpers are not runtime-callable; first-owner provisioning is schema-owner-only.
- The installed trigger set preserves immutable audit history, owner INSERT/update/delete protection and native control-plane lock-only updates.
- Runtime audit access is append/read only: no UPDATE, DELETE or TRUNCATE. Runtime direct source user UPDATE and native executor reporter SELECT are denied. Runtime source reporter SELECT is denied as well.
- Protected message/conversation/participant/consumer-session/preferences/onboarding/media/provenance fields remain unreadable by the runtime. Activity aggregate inputs are only `kind/readAt`; upload aggregate inputs only `mimeType/bytes/claimedAt`.
- The obsolete report overlay authority routine is absent.

The **actual codebase's `nativeCapabilityIssues` and nested runtime-boundary checker** were run against nine collected, bounded PostgreSQL catalog queries. Classification returned **zero issues**. This inspected ownership, role paths, callable inventory/ACL/search paths, all relevant table/column privileges, RLS flags and lock-only policies. It did not supply credentials, invoke source mutations or perform a real administrator authentication test.

## Intentional source RLS extensions

These are approved changes to schema security, not unexplained source-contract drift:

| Role target                     | Command | Policy kind | Added/installed policies                                                                                                                                 |
| ------------------------------- | ------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `anon`, `authenticated`         | ALL     | RESTRICTIVE | 27 `circles_app_deny_anon_authenticated` policies, one per source table, denying reads/writes                                                            |
| `circles_admin_runtime`         | SELECT  | PERMISSIVE  | 28 approved `circles_admin_read_*` / `circles_admin_parity_read_*` policies, combined with narrow table/column ACLs and API actor/resource authorization |
| `circles_admin_native_executor` | ALL     | PERMISSIVE  | 13 `circles_admin_native_exec_*` source policies, available only inside sealed approved routines and bounded by exact privileges                         |
| `circles_admin_native_executor` | UPDATE  | RESTRICTIVE | `circles_admin_native_users_lock_only` on `users`, WITH CHECK false, for locking without source identity updates                                         |

The original **27 `circles_app_runtime` policies remain present**. The source remains 27 RLS-enabled tables, **183 columns, 95 constraints, 70 indexes and eight enums**. No source application record was selected or changed by the installation checks, and the approved install contains no executed source-record mutation. Definitions/routines in the source app, ordinary application sessions and operational-health schema were not edited by this task. Extra policy coverage must be recognized as the exact approved extension; historical zero-drift reports describe the pre-install baseline, not the post-install total policy set.

Role-targeted permissive policies do not grant generic console or browser source access: clients have no schema/role path, runtime ACLs remain column-restricted, and server source reads/mutations still require current operator/session/provider/circle/platform authority. No global source moderation or app-user promotion was authorized.

## Explicitly not installed or activated

This list is the state immediately after migration `20261027090357`. Later the same day, child indexes, review handoffs, and the feature reader were installed separately. `circles_identity.provider_links` and a runtime password were already present by the later catalog check. See `docs/production-activation.md`. Confirmed absent at this install:

- ordinary `circles_identity` provider-link mapping / app migration `0014`;
- optional `circles_admin.review_handoffs` migration `0004`;
- optional `circles_admin.read_mobile_feature_settings()` reader.

No first-owner/operator/Supabase identity link, real account, password, MFA enrollment, provider configuration, dedicated runtime DSN, application feature/email opt-in, deployment, service restart or publication was performed. The existing ordinary app runtime role and application identity boundaries were preserved.

The local admin still returns liveness 200 but readiness **503 `{ready:false}`** and status **configured:false** because its dedicated credential is absent. **SQL installation success does not connect the console or certify operational 100% parity.** Credential configuration, schema-owner first-owner provisioning and real app-bound session/provider/resource validation require their own authorization. Optional integrations and a later accepted app-source re-pin remain separate gates.

## Evidence and source record

Private raw catalog receipts and exact input are under `/home/ubuntu/audits/circles-admin-approved-install-2026-10-27/`. `installed-capability-result.json` records nine queries and zero native/runtime-boundary issues; migration history records the version above. Public repository evidence contains only security metadata, not application/account row values or credentials.

Prior source/local-fixture proof remains **332 tests / 45 files**, TypeScript/build, 79 combined local PostgreSQL checks and standalone runtime/executor sealing. Those suites were not relabeled as production login/mutation tests after this approved installation. The reproducible bundle-generation manifest remains a source artifact; this receipt is the production execution record.
