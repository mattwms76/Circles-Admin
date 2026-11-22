# Admin database disaster-recovery runbook (`circles_admin` schema)

Scope: the standalone Circles admin console database, the schema
`circles_admin`, reached through `CIRCLES_ADMIN_DATABASE_URL` by the dedicated
`circles_admin_runtime` role (see `server/admin/config.ts`). The mobile app
database (`circles_app`, and the legacy MySQL starter tables) is out of scope.

## What lives in the schema, and why the audit log matters

Tables (from `drizzle/migrations/0001`-`0004`):

| Table                                | Contents                                                                                                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `operators`                          | Provisioned admin identities (owner/admin/moderator/analyst). The only source of admin authorization; a lost row silently locks an operator out.                                                                          |
| `sessions`                           | Admin session fingerprints with app binding and revocation.                                                                                                                                                               |
| `audit`                              | Append-only record of every admin action: actor, role, request id, action, target, note. `UNIQUE (actor_operator_id, request_id)`; runtime role has `SELECT, INSERT` only, never `UPDATE` or `DELETE` (migration `0002`). |
| `settings`                           | Single row of console settings (upload cap, report threshold).                                                                                                                                                            |
| `entity_state`                       | Admin-side state for mobile entities.                                                                                                                                                                                     |
| `report_reviews`                     | Moderation review decisions on reports.                                                                                                                                                                                   |
| `review_handoffs`                    | Handoff tokens for passing a review between operators (migration `0004`).                                                                                                                                                 |
| `auth_subjects`, `supabase_sessions` | Supabase Auth subject bindings and sessions (migration `0002`).                                                                                                                                                           |

Why the audit log matters for recovery integrity: the audit table is the
evidence trail for what every operator did. A restore that drops, truncates,
reorders, or tampers with audit rows destroys the ability to answer "who did
what, when" - and because the schema is append-only, any gap or duplicate is
itself proof that the restore is not a faithful copy. A restore is only
_trustworthy_, not just _working_, if the audit trail survives intact: row
count preserved, `created_at` monotonic, every `actor_operator_id` resolving
to a live operator row, and the `(actor_operator_id, request_id)` uniqueness
constraint still holding. The verification script below checks exactly these
properties.

## Backup procedure

The project ref for the admin database is `vvclcsqletcxzoaayqzq`
(`server/admin/config.ts`); adapt if that changes.

### Option A - standard `pg_dump` (hosts with raw TCP to Postgres)

Run from any machine that can reach the database, ideally with a
high-privilege role (NOT `circles_admin_runtime`, which cannot read
`auth_subjects`/`supabase_sessions`):

```bash
pg_dump --format=custom --no-owner --no-privileges \
  --schema=circles_admin \
  "$CIRCLES_ADMIN_DATABASE_URL" \
  > circles_admin-$(date -u +%Y%m%dT%H%M%SZ).dump
```

- `--schema=circles_admin` keeps the dump scoped to the admin schema.
- `--format=custom` (compressed, supports `pg_restore --list` for selective
  restores).
- `--no-owner --no-privileges` because roles/grants are re-established by the
  reviewed SQL in `integration/` (e.g. `circles-admin-grants.sql`), not by the
  backup.
- Store the dump encrypted (it contains operator emails, session fingerprints,
  audit notes) and record its SHA-256 next to it.

Capture the baseline row counts for post-restore comparison (the verification
script consumes this):

```bash
psql "$CIRCLES_ADMIN_DATABASE_URL" -At \
  -c "SELECT json_object_agg(table_name, count) FROM (" \
  -c "  SELECT 'operators', count(*) FROM circles_admin.operators UNION ALL" \
  -c "  SELECT 'sessions', count(*) FROM circles_admin.sessions UNION ALL" \
  -c "  SELECT 'audit', count(*) FROM circles_admin.audit UNION ALL" \
  -c "  SELECT 'settings', count(*) FROM circles_admin.settings UNION ALL" \
  -c "  SELECT 'entity_state', count(*) FROM circles_admin.entity_state UNION ALL" \
  -c "  SELECT 'report_reviews', count(*) FROM circles_admin.report_reviews UNION ALL" \
  -c "  SELECT 'auth_subjects', count(*) FROM circles_admin.auth_subjects UNION ALL" \
  -c "  SELECT 'supabase_sessions', count(*) FROM circles_admin.supabase_sessions UNION ALL" \
  -c "  SELECT 'review_handoffs', count(*) FROM circles_admin.review_handoffs" \
  -c ") t(table_name, count)" > circles_admin-baseline.json
```

### Option B - Supabase dashboard/HTTP path (when raw TCP is unavailable)

Some environments (agents, CI, locked-down networks) cannot open a raw TCP
Postgres connection; the egress proxy here, for example, only speaks
HTTP/HTTPS. In that case:

1. Supabase dashboard: open the project (`vvclcsqletcxzoaayqzq`), go to
   **Database → Backups**. Supabase takes automatic daily backups on paid
   plans; download the latest available backup from there, or trigger a
   manual one if the plan allows.
2. REST alternative for row data: query each table through the Supabase
   REST API (PostgREST) with a `service_role` key (kept in the Supabase
   dashboard's settings; never committed), paginating with `Range` headers:

   ```bash
   curl -s "$SUPABASE_URL/rest/v1/circles_admin.operators?select=id" \
     -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY"
   ```

   Repeat per table and write each result set to JSON. This exports row data
   only - policies, grants, and constraints are restored from
   `drizzle/migrations/` and `integration/*.sql` instead, which is the
   preferred source of truth anyway.

3. Supabase CLI variant: `supabase db dump --project-ref vvclcsqletcxzoaayqzq`
   uses the session pooler over a connection string the CLI prints; if raw
   TCP works through the pooler host from your machine, this is equivalent to
   Option A.

Whichever option produced the backup, record in the incident/drill note:
timestamp, source (pg_dump / dashboard backup / REST export), SHA-256, and
where it is stored.

## Restore procedure

Prerequisites: a target Postgres reachable by the person restoring, the
migrations applied or ready to apply, and `CIRCLES_ADMIN_DATABASE_URL`
pointing at the target for verification (the app's own role,
`circles_admin_runtime`, is sufficient for verification - it can read every
table it needs).

1. If the schema must be rebuilt from scratch, apply migrations in order
   (`drizzle/migrations/0001`-`0006`), then `integration/circles-admin-grants.sql`
   and `integration/circles-admin-security-install.sql` per their headers.
   These define the schema, grants, and RLS policies; never hand-copy them.
2. Restore the data:
   - From a `pg_dump` custom dump:
     `pg_restore --no-owner --no-privileges --data-only circles_admin-<...>.dump -d "$CIRCLES_ADMIN_DATABASE_URL"`
     (use `--schema=circles_admin`; add `--clean --if-exists` if restoring
     over a partially-populated schema).
   - From a dashboard backup: follow Supabase's restore flow for that backup
     type (typically restores the whole project database).
   - From a REST export: `INSERT` each table's rows in dependency order
     (operators first; audit and sessions reference it).
3. Re-apply the role grants from `integration/` if the restore recreated the
   schema, then confirm the app can sign in with a provisioned operator.
4. Run verification:

   ```bash
   CIRCLES_ADMIN_DATABASE_URL="<target>" \
   CIRCLES_ADMIN_RESTORE_BASELINE="$(cat circles_admin-baseline.json)" \
     node scripts/verify-admin-db-restore.mjs
   ```

   The script is read-only (every statement is a SELECT) and exits nonzero on
   any failure.

## Verification queries (what the script checks)

- Row counts per table match the baseline captured at backup time.
- Connected as the dedicated runtime role; target is a primary, not a standby.
- `settings` singleton row intact.
- Audit integrity: `created_at` monotonic (no reordered or truncated tail),
  every `actor_operator_id` resolves to an operator row (no orphaned audit),
  `(actor_operator_id, request_id)` still unique (no duplicated rows),
  `actor_role` values in domain.
- Session/operator referential continuity: every session's `operator_id`
  resolves; operator `status` values in domain.

Manual spot-checks worth doing on top of the script after a real restore:

```sql
-- newest audit rows match the last actions the operators remember taking
SELECT actor_name, action, target_kind, created_at
FROM circles_admin.audit ORDER BY created_at DESC LIMIT 20;
```

## Rehearsal checklist

| Item                | Answer                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who runs it         | The admin-database owner (whoever holds a high-privilege Supabase role and the service credentials). Restore rehearsal needs real credentials and a real (staging or disposable clone) database; it is an owner action, not an agent action.                                                                                                               |
| How often           | Quarterly, and after any migration that changes the `circles_admin` schema (a table added to the schema must also be added to `ADMIN_TABLES` in the verification script and to the baseline query).                                                                                                                                                        |
| Where               | A disposable branch/clone database (Supabase branch or separate project), never over production.                                                                                                                                                                                                                                                           |
| What proves success | 1. Backup produced and stored with SHA-256. 2. Restore completes into a schema whose migrations match `drizzle/migrations/`. 3. `node scripts/verify-admin-db-restore.mjs` exits 0 with the backup baseline. 4. A provisioned operator can sign in to the restored console. 5. The drill note records date, duration, and any deviation from this runbook. |
| Failure handling    | If the script exits nonzero, do not accept the restore: compare failing check to the baseline, re-dump, and re-restore. A gap in the audit table means the restore is untrustworthy even if the console works.                                                                                                                                             |
