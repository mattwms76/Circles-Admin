**Author:** Grok.

# Disposable PostgreSQL17 removal-hold rehearsal

This is finite synthetic validation, never a deployment, production fixture or approval to install SQL. `scripts/rehearse-removal-hold.py` creates a new OS-user-owned private directory under `/tmp`, initializes PostgreSQL17, binds only its Unix socket and deletes its cluster after proving the server stopped. It accepts only a local toolchain path and a **new private evidence directory outside the repository**. No deployment DSN, existing cluster or real records are accepted.

## Commands and required gates

Use a reviewed self-contained PostgreSQL17 toolchain. In this remediation environment the parent provides `/home/ubuntu/pg17/bin`; CI builds official PostgreSQL17.11 source. Do not substitute Ubuntu's default PostgreSQL16.

```bash
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI=true pnpm test:db:safety
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI=true POSTGRES_BIN=/home/ubuntu/pg17/bin \
  python3 scripts/rehearse-removal-hold.py --output /tmp/circles-removal-hold-evidence
# Entire database inventory, each rehearsal with its own fresh fixture:
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI=true POSTGRES_BIN=/home/ubuntu/pg17/bin pnpm check:db
```

`check:all` covers production/test/script TypeScript. `test:all` covers Vitest and Python, including runner safety tests. Real PostgreSQL E2E is deliberately outside Vitest's default discovery: the lifecycle probe has no `.test.ts`/`.spec.ts` suffix. `check:db` inventories explicit app-bound current-source/scoped/enhancement proof, runtime-boundary and executor-sealing rehearsals, handoff/step-up and admin-audit rehearsals, then removal-hold lifecycle. The finite `verify-enhancements.py` calls these current gates rather than obsolete single-scope commands. A failure is not silently counted as a skipped pass.

The dedicated `PostgreSQL 17 synthetic contracts` CI job uses read-only repository permissions and no app/provider secrets. Official source URL is `https://ftp.postgresql.org/pub/source/v17.11/postgresql-17.11.tar.bz2`; SHA256 is `dd27f2b3c59e73ed14aa3324901242bf69a032a6347805f274e6260322d42979`, verified against the official `.sha256` file. `scripts/install-postgres17-ci.sh` checks that pinned checksum **before** configuration/build. A configured workflow is not an executed CI result or branch-protection requirement.

## Exact-byte installation boundary

The runner pins the exact existing artifacts, including the rollback, before cluster creation and after behavior checks. It never edits or regenerates them:

| Artifact                                                                          | SHA256                                                             |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `integration/circles-admin-security-install.sql` (baseline source only)           | `78bb368e9982ea408abd7e7410f26ec7d12353afacb5219585ff70b718d76f6a` |
| `integration/prepared-security-20261027/004_native_application_binding.sql`       | `8ceed766315fdd281239c2953751e158d304dce6e02fa96643eb96523e863793` |
| `integration/prepared-removal-hold-20261203/001_native_removal_hold.sql`          | `db60a56f839a97c4ecccc22f1318f720260703c3d6f15c620d98c34d6fab4c25` |
| `integration/prepared-removal-hold-20261203/002_rollback_native_removal_hold.sql` | `1ab4d91811a17c6f4a2bbdee164ec7bdb46bfc5e1eb85432142db9abd3d04896` |

**Historical approval mismatch:** the October installation receipt names `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`, not the baseline source hash above. The fixture source pin is not new live approval. Resolve the discrepancy with an owner and preserve history; never reinstall the baseline file as a repair.

The fresh bootstrap superuser only creates the owner-shaped `postgres` role (NOSUPERUSER, CREATEROLE, BYPASSRLS). Exact installers execute as that schema owner. Source calls execute as the sealed `circles_admin_runtime`, whose SQL routines run as the NOLOGIN, NOSUPERUSER, NOINHERIT, NOCREATEROLE, NOBYPASSRLS native executor. No broad runtime grants or production authorization bypass are added.

## Behavioral assertion inventory

The probe first loads the preserved captured schema, auth fixture, exact base installer and app-bound004, then stages exactly the four existing current-source child indexes. It uses real durable synthetic operator sessions and `executeNativeAction` to exercise approved current-source moderation and payload-bound replay on that base catalog. Synthetic hold prerequisites are subsequently added from `scripts/removal-hold-fixture.sql`; no production data or app purge schedule is loaded.

It executes exact hold installation without approval to prove atomic refusal, then with the fixture-only owner approval setting. Actual catalog assertions inspect exact signatures, executor ownership, SECURITY DEFINER, safe search paths, runtime-only EXECUTE ACLs, narrow table privileges, returned transient SET/CREATE capabilities and FORCE RLS posture. They supplement, not replace, the actual SQL calls below.

The sealed runtime SQL calls assert post/media-reference/comment/reaction/pin preservation, a 90-day first-removal clock, duplicate request refusal without extra audit/lifecycle work, same-decision behavior, preservation of already-held/author-deleted source and clock, pending-appeal lookup, eligible restore with unchanged content, and purged or absent-post restoration refusal. Invalid audit digest and request-ID reuse must roll back hold/restore DELETE, moderation action and case state. Wrong app binding, lost source circle role, direct runtime access/SET ROLE and removal of the executor's FORCE-RLS policy must refuse without side effects. Exact rollback must reject missing approval, retain holds/tombstones byte-for-byte at the selected row level, drop optional routines/policies/grants, return creator capabilities, and restore executor-owned hard deletion for a fresh target.

These are assertions the executable probe enforces, **not a saved claim of execution**. Actual run counts, failures and cleanup results belong in its evidence directory or remediation receipt.

## Current-source API activation remains blocked

The current captured 27-table source contract omits `contentTakedowns` and `moderationAppeals`. The new full native-write readiness guard therefore correctly refuses the extended hold fixture with 503 before dispatch. The probe asserts this real current-source refusal and then exercises direct runtime SQL lifecycle separately. It never mocks readiness or disables the guard to obtain a positive API result.

A coordinated owner-reviewed **source-derived schema successor** and full API replay contract are required before exposing prepared hold/restoration through the API. The installed app-bound004 replay routine has no `post.restore` branch; that also needs separately reviewed additive SQL rather than rewriting004 history. The synthetic fixture only models columns used by the prepared routines; it does not certify the complete deployed mobile0035/0039/0045/0060 schema, purge worker, media cleanup, provider MFA, browser/native behavior or actual installed state.

## Cleanup and evidence

All child environments are allowlisted. Ambient PGHOST/PGSERVICE/PGPASSWORD, provider/database values, NODE_OPTIONS, shell startup and loader injection settings are ignored. A private child HOME and `/dev/null` PGPASSFILE/PGSERVICEFILE prevent ambient client configuration. PostgreSQL tools and server major are checked before initialization; live identity checks require the newly owned data directory, empty listen addresses and correct synthetic principal.

Commands have finite deadlines, database statement/lock timeouts and child process-group termination. Cleanup is attempted even if `pg_ctl start` failed after launching a server. The runner checks `pg_ctl status` before deleting the directory; if stop cannot be proved it fails and retains the cluster path rather than claiming successful deletion. Safety regressions exercise failed-start cleanup with actual fake local executables, wrong-major refusal, immutable-byte rejection, output preservation, path/DSN refusal, environment stripping and timeout termination without running a database.

Evidence includes `rehearsal.log` (assertion groups and actual catalog facts), `postgres.log`, and `results.json` (exact source hashes, server version, step exit codes, overall result and cleanup status). Retain failed evidence separately from any successful retry. No rehearsal result authorizes live SQL, provisioning, provider changes, deployment or feature enablement.
