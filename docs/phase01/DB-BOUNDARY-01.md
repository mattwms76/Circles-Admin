**Author:** Grok.

# DB-BOUNDARY-01 — Runtime authority and initial-owner sealing

## Delivered scope

This unit adds an additive runtime/initial-owner boundary without changing applied migrations `0001`–`0004`, API routes, provider bindings, source projections, durable sessions, immutable audit behavior, or mobile locking.

- `integration/circles-admin-runtime-preflight.sql` is a transaction-wrapped, read-only role preflight intended to run **before `0001` in the parent’s one outer installation transaction**. A missing runtime role is the only bootstrap state. A retained role must be exactly `LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`; any unsafe attribute, direct incoming member, outgoing membership, or transitive incoming path aborts. The only permitted direct incoming edge is PostgreSQL 16/17’s schema-owner creator edge with `ADMIN TRUE`, `INHERIT FALSE`, and `SET FALSE`. The preflight neither repairs roles/memberships nor resets credentials/passwords.
- The existing runtime pre-grant block in `integration/circles-admin-parity-grants.sql` now explicitly creates the exact role posture only if absent, then applies the same no-repair attribute/path guard before its remaining grants or function DDL. No scoped helper was added there.
- `drizzle/migrations/0005_admin_runtime_boundary.sql` is additive. It replaces the owner trigger with an INSERT-aware form, keeps existing owner metadata immutable, rejects non-owner-to-owner updates, and narrows the named runtime INSERT RLS policy to `role <> 'owner'`. Existing owner rows are neither updated nor deleted.
- `0005` adds `circles_admin.provision_initial_owner(uuid, text, text, text)`: a schema-owner-owned, fixed-search-path `SECURITY DEFINER` routine. It requires a direct schema-owner login, validates the supplied identity, serializes first-owner provisioning with a transaction advisory lock, permits only an existing `circles_app.users."openId"` of 1–64 characters, and does not create or promote a source user. Any historical owner record, including revoked, causes later calls to deny. `PUBLIC`, `anon`, `authenticated`, `service_role`, `circles_admin_runtime`, and `circles_admin_native_executor` have no `EXECUTE` grant.
- `server/admin/runtime-boundary.ts` adds bounded, sanitized PostgreSQL catalog inspection for the runtime attributes, all membership directions/path depths, and the initial-owner routine owner/definer/search-path/ACL contract. `nativeCapabilityIssues` now incorporates it, so the existing authenticated parity readiness path makes `sourceWritesReady` fail closed on boundary drift. No raw catalog definitions, roles beyond fixed issue labels, or secrets are returned.
- `scripts/rehearse-runtime-boundary.sh` and `.ts` provide a standalone local PostgreSQL 16 rehearsal. The shell strips credential-like environment variables, uses private Unix sockets and the reviewed source/Auth fixtures, creates no service or deployment connection, builds a temporary one-outer-transaction payload without modifying the parent-owned bundle, and removes each disposable cluster on exit.

## Changed paths

| Path                                                 | Change                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `integration/circles-admin-runtime-preflight.sql`    | New atomic retained-runtime preflight.                                                                 |
| `integration/circles-admin-parity-grants.sql`        | Modified only the existing runtime pre-grant block.                                                    |
| `drizzle/migrations/0005_admin_runtime_boundary.sql` | New additive owner/initial-owner boundary migration.                                                   |
| `server/admin/runtime-boundary.ts`                   | New bounded sanitized readiness catalog checker.                                                       |
| `server/admin/runtime-boundary.test.ts`              | New unit coverage of attributes, all membership directions, creator-edge options, ACLs, and redaction. |
| `server/admin/parity-capabilities.ts`                | Incorporates the runtime-boundary issues into existing authenticated capability readiness.             |
| `server/admin/parity-capabilities.test.ts`           | Extends the catalog fixture to satisfy and exercise the added readiness calls.                         |
| `scripts/rehearse-runtime-boundary.ts`               | New actual local SQL behavior assertions.                                                              |
| `scripts/rehearse-runtime-boundary.sh`               | New credential-stripped disposable PostgreSQL 16 harness.                                              |
| `docs/phase01/DB-BOUNDARY-01.md`                     | This report.                                                                                           |

## Public export and integration handoff

`runtimeBoundaryIssues(pool: AdminQueryClient): Promise<string[]>` is exported from `server/admin/runtime-boundary.ts`. It is already consumed by the existing `nativeCapabilityIssues` path; no HTTP route, REST endpoint, or first-owner API was introduced.

Parent-owned bundle/rehearsal assembly must:

1. Add `integration/circles-admin-runtime-preflight.sql` as the first source in `scripts/build-security-bundle.py` so its wrapper is flattened into the parent’s atomic bundle before `0001` and before every grant.
2. Add `drizzle/migrations/0005_admin_runtime_boundary.sql` after the existing security migrations (after `0003` in the current security bundle order), then regenerate the parent-owned `integration/circles-admin-security-install.sql` and its hash artifact.
3. Wire `scripts/rehearse-runtime-boundary.sh` into the parent-owned rehearsal/bundle process as appropriate. This unit intentionally did not change `integration/circles-admin-security-install.sql` or `scripts/rehearse-admin.sh`.

## Validation executed

All commands were run locally without a deployment database, real account, provider operation, or production credential.

```bash
# Credential-stripped focused unit tests and TypeScript validation
for key in $(compgen -e); do
  [[ "$key" =~ DATABASE|SUPABASE|JWT|AI_|PROJECT_ID|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS ]] && unset "$key"
done
pnpm exec vitest run server/admin/runtime-boundary.test.ts server/admin/parity-capabilities.test.ts
pnpm exec tsc --noEmit
```

Result: **2 test files / 24 tests passed**; TypeScript exited 0.

```bash
# Formatting check for all changed TypeScript files owned by this unit
pnpm exec prettier --check \
  server/admin/runtime-boundary.ts \
  server/admin/runtime-boundary.test.ts \
  server/admin/parity-capabilities.ts \
  server/admin/parity-capabilities.test.ts \
  scripts/rehearse-runtime-boundary.ts
```

Result: all listed TypeScript files match Prettier. This repository has no configured Prettier parser for `.sql` or `.sh`; their syntax and executed behavior were checked below rather than claiming a formatter result for unsupported file types.

```bash
# Unit-only static hygiene
bash -n scripts/rehearse-runtime-boundary.sh
git diff --check -- \
  integration/circles-admin-runtime-preflight.sql \
  integration/circles-admin-parity-grants.sql \
  drizzle/migrations/0005_admin_runtime_boundary.sql \
  server/admin/runtime-boundary.ts \
  server/admin/runtime-boundary.test.ts \
  server/admin/parity-capabilities.ts \
  server/admin/parity-capabilities.test.ts \
  scripts/rehearse-runtime-boundary.ts \
  scripts/rehearse-runtime-boundary.sh
```

Result: exited 0. A local Python shape assertion also confirmed exactly one `BEGIN;` and one `COMMIT;` wrapper in each new SQL source, matching the parent bundle builder contract.

```bash
# Standalone credential-stripped PostgreSQL 16.15 Unix-socket rehearsal
scripts/rehearse-runtime-boundary.sh
```

Result: exited 0. The rehearsal passed four dirty preflight rollback cases (unsafe `CREATEROLE`, unapproved direct incoming membership, outgoing membership, and transitive incoming membership); ten actual PostgreSQL boundary assertions (exact runtime attributes, sealed creator edge, authenticated readiness, direct RLS/trigger runtime denials, missing/overlength source denial, one source-link success, second denial, immutable owner fields, routine owner/path/ACL); and the additive upgrade assertion preserving a legacy owner record. The temporary test DML grant is made only inside the disposable cluster to exercise the RLS/trigger boundary directly, and is revoked before final ACL verification.

## Limitations and gates

This is source and disposable-fixture evidence only. No live database access, migration application, Supabase/provider/account operation, runtime service start/restart, production activation, real MFA flow, or production validation occurred. The owner-reviewed parent bundle must still be assembled, reviewed, and separately approved before any deployment use. The initial-owner routine is deliberately SQL-only; an owner must provide an explicitly approved existing source `openId` and invoke it through the reviewed schema-owner procedure, not through this console.

## Parent integration result

The final atomic bundle includes preflight before all grants and additive `0005`/`0006`. Parent corrected lower-role DELETE handling and added a restrictive owner INSERT guard alongside the required permissive lower-role policy. The standalone final drill passed 17 assertions (four dirty-role rollback cases, 12 runtime/owner assertions and one legacy-owner preservation case). Combined source/local evidence is in `verification.md`; no production installation is claimed.
