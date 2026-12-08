**Author:** Grok.

# circles_admin backup/restore drill

The admin control plane (operators, sessions, the append-only audit log,
entity state, settings) lives in one Supabase Postgres project. This drill
proves the recovery mechanism: a `pg_dump` of the schema restores into a clean
database with row-for-row fidelity and its defensive shapes intact.

## Run it

Against a disposable local PostgreSQL the runner may create databases in:

```sh
node scripts/drill-admin-backup-restore.mjs \
  --pg-bin /usr/lib/postgresql/<version>/bin \
  --host /tmp --port 55432 --user postgres --out /tmp/admin-backup-drill
```

Every check must print PASS and the run exits 0. Evidence is written to
`drill-evidence.json` in the output directory (check list, Postgres version,
exact commands).

## What it proves

1. The reviewed schema (`drizzle/migrations/0001_circles_admin_schema.sql`)
   applies cleanly to an empty database.
2. `pg_dump --schema=circles_admin` produces a restorable dump.
3. The restore lands in a clean database without errors.
4. Row counts match for every table; audit content is byte-identical.
5. Constraints and indexes survive: the audit FK, the 54 check constraints,
   the one-active-owner partial unique index, session expiry indexes.
6. Audit primary-key uniqueness survives (append-only posture is a property
   of the restored data, not of anything added afterwards).

## Production path

The production backup is the same invocation against the real admin DSN:

```sh
pg_dump --schema=circles_admin --no-owner --no-privileges \
  --file "circles_admin_<utc-date>.sql" "<ADMIN_DSN>"
```

A production restore applies that dump into a clean database, then re-runs the
reviewed hardening migrations (`0002`–`0006`) to re-establish grants and role
posture against the target host's actual roles, **before** any endpoint is
exposed. The drill deliberately does not re-derive Supabase; the later
migrations refuse to run outside the real context by design.

## Honest boundaries

- This drill is disposable-host evidence. It is not Supabase provider
  evidence and exercises no production credentials.
- The drill runs on whatever local Postgres major is available; production
  restore compatibility should additionally be spot-checked once against a
  PostgreSQL 17 disposable host to match the Supabase major before relying
  on the path in anger.
- The dump carries `--no-owner/--no-privileges`; grants are re-established
  post-restore, never assumed.
- Recommended cadence: re-run after any schema migration lands, and monthly.
