**Author:** Grok.

# Circles administrator database findings — expanded details

**Evidence:** the read-only audit on 27 October 2026, approximately 09:48–09:53 UTC. This follow-up analyzes saved metadata and current source offline; it is not a new live database scan. No SQL migration, deletion, grant, role, account/provider action or deployment was performed.

## 1. The two trigger helpers

Both routines are owned by `postgres`, return `trigger`, use PL/pgSQL and are **SECURITY INVOKER**, not SECURITY DEFINER. Their saved `proconfig` is null: neither has a fixed function-local `search_path`. Direct EXECUTE is denied to `anon`, `authenticated`, `service_role` and `circles_admin_runtime` in the observed metadata. Trigger invocation on already-authorized table operations is distinct from a direct function call.

### `circles_admin.touch_updated_at()`

**Body:**

```sql
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
```

**Wiring:** enabled `circles_admin_operators_touch`, row-level BEFORE UPDATE on `circles_admin.operators`.

**Purpose:** maintain the operator row's last-update timestamp.

**Finding:** `now()` is an unqualified callable lookup. A fixed function-local path would make its resolution explicit and future-proof. An invoker's implicit `pg_catalog` normally precedes ordinary path entries; a shadow callable matters only if a caller can arrange a schema explicitly before `pg_catalog` and supply a matching callable. The observed runtime roles cannot CREATE in the inspected `public`, `private`, `circles_app` or `circles_admin` schemas and have sealed role paths. This is a low-exploitability hardening gap, not evidence of table-owner privilege escalation or private-data exposure.

### `circles_admin.reject_audit_mutation()`

**Body:**

```sql
BEGIN
  RAISE EXCEPTION 'circles_admin.audit is immutable';
END;
```

**Wiring:** enabled `circles_admin_audit_immutable`, statement-level BEFORE DELETE/UPDATE/TRUNCATE on `circles_admin.audit`.

**Purpose:** reject alteration/removal of audit history, in addition to runtime ACL restrictions.

**Finding:** the unset-path advisor is accurate as configuration hygiene, but this body contains no relation or callable name lookup. It does not reveal a search-path exploitation primitive or acquire owner privileges. Altering or disabling the trigger would require a separate privileged capability not demonstrated by this warning.

### Narrow proposed hardening

Set the local path to `pg_catalog` on exactly these two existing zero-argument signatures in a new, separately reviewed additive migration. Preserve SECURITY INVOKER, owner, body, ACL and trigger wiring. Do not broaden callable/table privileges or rewrite applied migration files.

The approved installed bundle remains immutable at SHA-256 `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`; it must not be regenerated or rerun for this change. Rehearse path configuration and normal timestamp/immutable-audit behavior in an isolated database before seeking approval for a production payload.

**Source references:** `drizzle/migrations/0001_circles_admin_schema.sql:93–106,129–140`; approved bundle `:203–218,240–250`.

[Advisor remediation reference](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable)

## 2. Nine foreign keys without covering child indexes

These are missing **covering child-side indexes** reported by the advisor, not nine named indexes already required by PostgreSQL. Parent primary/unique indexes do not substitute for child FK indexes.

| Affected table                 | Child column           | Foreign-key constraint                     | Parent / delete behavior                                                                                        |
| ------------------------------ | ---------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `circles_admin.entity_state`   | `updated_by`           | `entity_state_updated_by_fkey`             | `circles_admin.operators(id)` / RESTRICT                                                                        |
| `circles_admin.report_reviews` | `reviewer_operator_id` | `report_reviews_reviewer_operator_id_fkey` | `circles_admin.operators(id)` / RESTRICT                                                                        |
| `circles_admin.settings`       | `updated_by`           | `settings_updated_by_fkey`                 | `circles_admin.operators(id)` / SET NULL                                                                        |
| `circles_app.circles`          | `pinnedPostId`         | `circles_home_pinned_post_id_fkey`         | `circles_app.posts(id)` / SET NULL; NOT VALID                                                                   |
| `circles_app.comments`         | `authorId`             | `comments_authorId_fkey`                   | `circles_app.users(id)` / CASCADE                                                                               |
| `circles_app.messages`         | `authorId`             | `messages_authorId_fkey`                   | `circles_app.users(id)` / CASCADE                                                                               |
| `circles_app.moderationCases`  | `subjectUserId`        | `moderationCases_subjectUserId_fkey`       | `circles_app.users(id)` / SET NULL                                                                              |
| `circles_app.reports`          | `reporterId`           | `reports_reporterId_fkey`                  | `circles_app.users(id)` / CASCADE                                                                               |
| `private.store_transactions`   | `user_id`              | `store_transactions_user_id_fkey`          | captured definition references `profiles(id)` / CASCADE; confirm parent schema in a future scoped catalog query |

The first eight column mappings/definitions use the saved fresh constraint inventory. The private store FK's definition comes from the committed metadata snapshot, paired with the fresh advisor's schema/table/constraint/column-position notice; the private parent schema was not independently resolved by the fresh constraint query. It must not be guessed as the selected app's `users` table.

### Suggested review order

Review potentially growing child tables (`comments`, `messages`, `reports`, `moderationCases`) for joins and parent deletion checks first, using actual traffic and row/cardinality evidence. Review optional circle pins for parent-post deletion and null distribution. Treat `settings` as a low-priority candidate because it is a singleton; retained `entity_state`/`report_reviews` should be evaluated against their current historical purpose, not assumed to be active write-heavy features. Coordinate the private transaction table with its separate owner.

For each justified candidate, inspect existing leading-key/composite coverage and propose one appropriately ordered index—not a blind nine-index addition. Account for write overhead, nullable columns, concurrent-build/transaction restrictions, lock budgets and backup/source-contract parity. No performance improvement or new index was measured/installed here.

[Advisor remediation reference](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys)

## 3. All twelve overlapping-policy combinations

Every pair below targets only **`circles_admin_runtime`** and is **PERMISSIVE**. The saved effective predicates are exact duplicates. The offline analyzer confirms twelve structural combinations and does not evaluate SQL or resolve arbitrary inherited-role paths. The existing sealed runtime-role boundary and source review supply the relevant role-context check for this case.

### Ten source SELECT pairs

For all ten, `USING = true`, `WITH CHECK = NULL`, command SELECT. A consistent naming choice is to retain the reviewed `circles_admin_parity_read_*` family.

| Table                     | Retain candidate                        | Retire candidate                 |
| ------------------------- | --------------------------------------- | -------------------------------- |
| `circles_app.circles`     | `circles_admin_parity_read_circles`     | `circles_admin_read_circles`     |
| `circles_app.comments`    | `circles_admin_parity_read_comments`    | `circles_admin_read_comments`    |
| `circles_app.liveViewers` | `circles_admin_parity_read_liveviewers` | `circles_admin_read_liveviewers` |
| `circles_app.memberships` | `circles_admin_parity_read_memberships` | `circles_admin_read_memberships` |
| `circles_app.posts`       | `circles_admin_parity_read_posts`       | `circles_admin_read_posts`       |
| `circles_app.profiles`    | `circles_admin_parity_read_profiles`    | `circles_admin_read_profiles`    |
| `circles_app.reactions`   | `circles_admin_parity_read_reactions`   | `circles_admin_read_reactions`   |
| `circles_app.reports`     | `circles_admin_parity_read_reports`     | `circles_admin_read_reports`     |
| `circles_app.streams`     | `circles_admin_parity_read_streams`     | `circles_admin_read_streams`     |
| `circles_app.users`       | `circles_admin_parity_read_users`       | `circles_admin_read_users`       |

PostgreSQL combines applicable permissive policies with OR. `true OR true` remains `true` with one survivor. Removing a duplicate would not grant columns, add source writes or replace current operator/circle/platform authorization in the server. Protected reads and narrowed ACLs must remain intact.

The parity-read family is generated by the approved allowlist at `integration/circles-admin-security-install.sql:736–757`. The older generic family comes from the legacy grants artifact (`integration/circles-admin-grants.sql:48–70`).

### Two audit combinations

| Table / action                 | Retain candidate                     | Retire candidate                    | Effective condition                                              |
| ------------------------------ | ------------------------------------ | ----------------------------------- | ---------------------------------------------------------------- |
| `circles_admin.audit` / SELECT | `circles_admin_runtime_audit_select` | `circles_admin_parity_audit_read`   | Both USING true                                                  |
| `circles_admin.audit` / INSERT | `circles_admin_runtime_audit_insert` | `circles_admin_parity_audit_append` | Both the same active-operator/current-declared-role EXISTS check |

The runtime-audit family is the later control-plane boundary definition (`integration/circles-admin-security-install.sql:1644–1656`; security migration `0002_supabase_admin_security.sql:184–196`). The effective INSERT predicate is:

```sql
EXISTS (
  SELECT 1
  FROM circles_admin.operators o
  WHERE o.id = audit.actor_operator_id
    AND o.status = 'active'
    AND o.role = audit.actor_role
)
```

`A OR A = A`: retaining one copy preserves this condition. **Do not replace it with true.** This predicate checks the inserted row's referenced operator status and declared role; it does not independently bind that ID to a logged-in HTTP caller. Server session/current-actor binding remains a separate requirement.

### What must remain unchanged

- Separate `circles_admin_native_audit_read` and `circles_admin_native_audit_append` policies, scoped to the NOLOGIN native executor.
- All native executor operation policies and exact privilege sealing.
- All 27 restrictive `circles_app_deny_anon_authenticated` policies.
- Restrictive `circles_admin_native_users_lock_only` and control-plane lock-only protections.
- Audit immutability triggers and denied UPDATE/DELETE/TRUNCATE privileges.
- All table/column/schema/routine ACLs, source actor/resource checks, native operation semantics and ordinary app-runtime policies.

These are different roles, commands or restrictive defenses—not duplicates to collapse.

### Dependencies and expected benefit

The source review found no literal target-name dependency requiring an application classifier/fixture/manifest change for these exact twelve removals. The app policy comparator preserves captured ordinary policies and permits dedicated admin additions (`server/admin/parity-service.ts:1513–1545`). Do not alter unrelated source-denial or optional handoff assertions.

The **historical audit expectation** is still 69 approved additions and 96 source policies. A future approved ten-source-policy removal would produce 86 source policies; an explicit successor expectation/receipt must recognize that delta rather than silently modifying the original approval history. Removing the two audit duplicates would change the observed admin policy count from 28 to 26. These are proposed post-change counts only, not current database state.

Legacy grants/installer paths can reintroduce duplicate names. Preserve the installed bundle and applied migrations; document an approved successor migration's ordering and guard against running older provisioning scripts afterward. Do not edit/rerun the immutable installer to achieve cleanup.

Expected benefit is simpler catalog inspection and potentially less redundant predicate/planning work. Constant-true duplicates may have negligible practical cost; the duplicate audit EXISTS check is a more plausible optimization target, but the planner may simplify it. **No speedup, latency improvement or doubled evaluation cost has been measured.**

### Required isolated rehearsal before any approval request

1. Prove the exact twelve retirement candidates disappear and the twelve canonical survivors retain role/command/USING/WITH CHECK semantics.
2. Prove ACLs, restrictive policies, role closure, native sealing and protected-column/resource authorization do not change.
3. Exercise audit INSERT with an active existing operator and matching role; reject nonexistent/inactive operator and mismatched role. Separately test HTTP/session actor binding rather than pretending the SQL predicate proves caller identity.
4. Prove runtime audit UPDATE/DELETE/TRUNCATE remain denied and the immutable trigger still rejects owner-side mutation attempts; retain native audit behavior.
5. Verify ordinary app policies, source table/column/index/enum contracts, exact-circle privacy and native lock-only boundaries remain unchanged; run existing catalog/readiness checkers.
6. Capture an explicit post-successor metadata expectation and migration sequencing/rollback plan. Use only isolated synthetic fixtures for rehearsal.

This report requests no production action. Applying any chosen hardening, index or policy change requires a separately reviewed exact payload and approval.

[Advisor remediation reference](https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies)

## 4. Reusable skill

The reusable `supabase-readonly-audit` skill preserves the process: clarify cleanup scope, discover the current project, inspect bounded read-only catalogs/advisors, compare exact source contracts offline, interpret warnings against authorization intent, and deliver evidence-based proposals without activation.

Its resources include a safe MCP envelope parser, conservative policy-overlap analyzer, synthetic offline regression tests, catalog/security interpretation references, a dated Circles case and a report template. It contains no credentials, live account data or automatic database executor. The historical case is guidance, never authorization or a fixed target for another project.
