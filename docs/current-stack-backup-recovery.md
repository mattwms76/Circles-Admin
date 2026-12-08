**Author:** Grok.

# Current-stack backup and recovery acceptance (G29)

This is a finite, credential-free PostgreSQL 17 **synthetic** acceptance drill for the current standalone React/TypeScript/Vite + Express/pg Admin source. It supplements, and does not rewrite or supersede the historical migration-0001 evidence in `docs/admin-backup-drill.md` or `scripts/drill-admin-backup-restore.mjs`. It is not a production backup tool and cannot accept a DSN, host, existing cluster, credentials, arbitrary fixture, or deployment target.

## Commands and prerequisites

Use the repository's existing locked Node/tsx/pg dependencies, an unprivileged OS user, Python 3, and matching PostgreSQL 17 `postgres`, `initdb`, `pg_ctl`, `psql`, `pg_dump`, `pg_dumpall`, and `pg_restore` binaries. This runner installs no dependencies. Every binary's major version is checked before a cluster starts. The only optional inputs are an absolute, symlink/traversal-free local binary directory and a **new** private evidence directory outside the repository.

```sh
# Focused runner; the output must not already exist.
env -i HOME=/nonexistent PATH="$PATH" LANG=C.UTF-8 \
  python3 scripts/rehearse-current-backup.py \
  --postgres-bin /home/ubuntu/pg17/bin \
  --output /tmp/circles-current-backup-evidence-new

# Focused safety tests, no PostgreSQL server, credentials or external services.
env -i HOME=/nonexistent PATH="$PATH" LANG=C.UTF-8 PYTHONDONTWRITEBYTECODE=1 \
  python3 scripts/test-rehearse-current-backup.py -v

# Parent-integrated entry points; POSTGRES_BIN is a local binary-path setting.
POSTGRES_BIN=/home/ubuntu/pg17/bin pnpm check:db:backup
POSTGRES_BIN=/home/ubuntu/pg17/bin pnpm check:db
pnpm test:db:safety
```

`check:db:backup` runs only this acceptance. `check:db` runs the central finite inventory sequentially, including this stage after the existing hold rehearsal. `test:db:safety` includes the new Python runner safety suite alongside existing cases. Do not run the entire inventory concurrently with other workers. The focused commands above, not the central inventory, were used for G29's local evidence. PATH must locate the already-installed Node binary; child environments are reconstructed with a private HOME and a fixed tool PATH, not copied from the invoking shell. No `.env` file is sourced. Inherited application/provider/database/signing/loader/shell values are not forwarded. PostgreSQL password/service files are disabled.

## Source-backed fixture and install order

The source cluster uses the existing complete `fixtures/circles-current-schema.sql` and minimal managed-Auth fixture `fixtures/supabase-auth.sql`. The schema-owner-shaped `postgres` is **not a superuser**; it retains the immutable installer's required CREATEROLE/BYPASSRLS posture. Synthetic `supabase_admin` owns Auth; runtime and native executor roles remain separate and sealed.

Installation order is the exact baseline `integration/circles-admin-security-install.sql`, exact prepared `004_native_application_binding.sql`, then separate existing migrations 0004 (handoffs), 0007 (retention helper), 0008 (saved views), 0009 (assignment), 0010 (step-up windows), 0012 (private source identity), and the feature-settings reader. The baseline bundle already contains 0001/0002/0003/0005/0006; they are not replayed on top as a substitute for the current stack. The unapproved 0011 suspension/takedown draft is deliberately not installed.

The four child indexes absent from the historical 70-index fixture are staged from the actual `MOBILE_SCHEMA` definitions, bringing its accepted source index inventory to 74. No missing constraints are copied from a weaker historical fixture to obtain a pass. The actual `sourceParityStatus` must certify the base as write-ready, and `nativeCapabilityIssues` must accept the installed exact sealed signatures, ACLs, roles, and private boundaries. All selected SQL/schema source hashes are recorded before and checked after the drill. Exact baseline/004/hold pins are fixture review guards, **not** approval to replay a historical live installer or reconciliation of the separate historical approval/hash discrepancy.

The optional cycle reuses `scripts/removal-hold-fixture.sql` and installs the exact owner-gated prepared `001_native_removal_hold.sql` only inside the owned synthetic cluster. This fixture supplies the narrow hold/appeal columns needed by that artifact, not the complete consumer-app migrations or purge/media scheduler.

## Dump, restore and evidence

The runner owns two fresh 0700 `/tmp/circles-g29-source.*` and `/tmp/circles-g29-restore.*` directories and PID markers. They use G29-only Unix-socket ports 55529/55530, rejected host authentication, no TCP listener, and 0700 sockets. It verifies server major, data directory, principal and database before fixture work. It never connects to a cluster discovered from inherited PG settings.

It dumps synthetic role definitions/memberships using `pg_dumpall --roles-only --no-role-passwords`, and dumps the **whole synthetic database**, including source and minimal Auth dependencies, using `pg_dump --format=custom --exclude-table-data=circles_admin.step_up_windows`. Owners and ACLs are retained: no `--no-owner`, `--no-privileges`, or trigger-disabling restore shortcut is used. Base and optional hold snapshots restore into separate clean databases with `pg_restore --exit-on-error --single-transaction`.

Both fresh clusters intentionally use the same `initdb` bootstrap principal `fixture_superuser`, preserving PostgreSQL 17's bootstrap-grantor identity. An evidence copy of the generated role dump skips only the single already-existing `CREATE ROLE fixture_superuser`; every ALTER and GRANT byte and the original generated dump are retained. Unexpected/multiple bootstrap-create framing fails closed. This local superuser role is fixture orchestration, never an application or deployed role.

OID-independent fidelity checks cover 12 catalog groups: roles, memberships including grantor and PG17 SET/INHERIT options, schemas, relation ownership/ACL/RLS, columns/defaults/column ACLs, constraints and validation flags, indexes, policies, triggers, exact routine definitions/owners/ACLs/search paths, default ACLs and enums. Every synthetic table row and sequence state is hashed and compared, except the explicitly excluded step-up data. A narrow normalization handles PostgreSQL 17's equivalent literal varchar-array-to-text-array deparser rewrite in Admin CHECK/RLS expressions; it does not remove arbitrary casts, changed values, FK actions or NOT VALID flags.

Behavioral checks separately prove current-source new native calls and canonical replay, replay denial after membership loss, exact application affinity, private source-identity lookup, expired/revoked/missing-provider denial, protected Auth mappings/bindings, runtime direct-write/read denials, append-only audit, and saved-view RLS filtering. Optional proof retains first-removal clocks, pending appeal state, media references, pins, comments, reactions, author-deletion refusal, purged tombstones, sealed SQL restoration, and actual FORCE RLS denial with atomic source/audit rollback. These are SQL/service assertions, not rendered browser or consumer-device journeys.

Evidence remains in the new private output directory: `results.json`, `rehearsal.log`, per-cluster server logs, original/derived synthetic role dumps, base/hold archives, source snapshots, fidelity summaries and invalidation summaries. Treat all real backups as sensitive even though these contain only synthetic rows. The runner has a 600-second work deadline, per-command deadlines, 30-second SQL/2-second lock limits (tighter in pg clients), bounded startup and cleanup. It attempts stop even after failed start, requires stopped proof before deleting only an owned directory, and treats cleanup timeouts, uncertainty, failed stop after successful start, or deletion failure as failure. Do not wildcard-kill processes or remove retained evidence paths; investigate the exact owned path if cleanup cannot prove termination.

## Intentional authentication invalidation

The restored target is never exposed. Fidelity/authority assertions run inside that private target first. Before successful recovery acceptance, **every restored Admin durable session and captured consumer application-session row is marked revoked** while rows, old revocation clocks, provider binding history, operators, source identities, audit and other evidence are retained. Both ordinary and provider-bound restored fingerprints then fail durable reads/native authority. This conservative policy prevents an old snapshot from resurrecting an otherwise-valid fingerprint whose revocation occurred after backup. Fresh authentication is required after recovery; signing-key rotation is not used as a substitute for durable revocation.

Step-up use windows restore with schema/grants intact and **zero rows**; their old bounded MFA authority must not survive recovery. Current 0010 grants keep that table private but do not ENABLE/FORCE RLS; the drill records and checks this exact historical posture instead of silently claiming all Admin tables are RLS-protected. A separately reviewed additive hardening successor would be required to change it.

The current standalone Admin has OAuth browser nonce cookies, not a `circles_auth` database pending-state store. No provider access token, browser storage, OAuth nonce/CSRF cookie, or runtime signing secret is put into this fixture or archive. Operators must abandon pending login flows and recreate current-origin browser state; restoring a DB cannot certify browser-cookie or provider one-time-code invalidation. Existing origin/nonce checks are not replaced by this runner. Actual signed-provider/HTTP/browser acceptance remains open.

## Current limits and future extension seams

The hold/appeal extension is **not** accepted by the current frozen source schema. Both new API calls and base replay remain fail-closed at source readiness after that extension, and exact 004 `native_assert_replay` has **no `post.restore` branch**. The drill explicitly proves these denials before testing the direct sealed SQL mechanism. It does not invent a source-schema successor, grant an API fixture bypass, or claim G11 activation. Extend these phases only after owner-reviewed app-derived schema and additive replay successors exist; add actual SQL/API new-call/replay acceptance without editing 004 or the prepared hold history.

The captured source includes eleven NOT VALID constraints; restoring their exact flags preserves future-write enforcement but does not certify legacy rows. The minimal Auth fixture and broad synthetic owner backup privilege do not prove a provider supports exporting/restoring managed Auth objects or grants. Source private-message/provider/media implementation and consumer purge/cron schedules are outside this fixture. Session retention's helper is present, but no real cron/hosting scheduler, storage object backup, release, TLS ingress, native device, provider compatibility, RPO/RTO, retention, cadence, or actual recovery target is certified.

Before an authorized real recovery, the owner must select and separately approve the provider/host recovery mechanism, exact target and topology, credential handling, backup encryption/key custody, backup cadence/retention and RPO/RTO, source/Auth/storage consistency, installed catalog/role evidence, one-time-state discard and fleet-wide session invalidation policy, and post-recovery fresh-account/provider/device acceptance. This synthetic runner cannot be repurposed with a production DSN. Never reinstall the baseline/004 history merely because a restore failed: preserve evidence, inspect the exact catalog and apply only separately reviewed recovery payloads. Parent-owned package/central inventory/CI wiring is separate from G29's four new implementation/documentation files.
