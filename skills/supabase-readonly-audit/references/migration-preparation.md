**Author:** Grok.

# Prepare migrations only when explicitly requested

Generating a SQL artifact is not authorization to apply it. Keep the default audit workflow read-only. When the user explicitly asks for migration scripts, prepare reviewed files and isolated validation without using a live DSN, Supabase apply_migration, account/provider actions or source activation.

## Establish the exact change set

Use saved/current confirmed catalog evidence, source ownership and immutable approved history. Record its age and limits; refresh production metadata only if authorized and necessary. Name a successor artifact rather than editing/regenerating an installed migration. Do not assign a sequential app migration number without the owning app's agreement. Keep generated drafts outside its auto-run migrations directory unless the user specifically requests source integration.

Separate independent operations into distinct files and record final byte hashes. Include intended objects, prerequisites, execution mode, guard behavior, lock/statement budgets, rollback limitations and explicit PREPARED ONLY status. Do not embed credentials or a deployment connection.

## Search-path hardening

Use ALTER FUNCTION on exact signatures. Verify expected owner, language/result type, invoker/definer mode, body and trigger wiring before alteration. Preserve body, security mode, owner, ACL and all unrelated configuration. Permit a guarded replay only if the exact intended result remains; reject drift rather than silently repairing it. Use a transaction for atomic function configuration changes with bounded lock/statement timeouts and postcondition checks.

## Foreign-key indexes

Choose specifically requested/high-priority child columns, inspect current index names/leading-key coverage, FK shape and target, table/column ownership and type. Avoid redundant indexes and generic IF NOT EXISTS that accepts an invalid or wrong-definition name collision.

For online production candidates, CREATE INDEX CONCURRENTLY must execute as individual top-level autocommit commands. Do not wrap it in BEGIN, a DO block, a migration runner's transaction or a single multi-statement query string that implicitly groups commands. State this prominently. A failed concurrent build can leave an invalid index; inspect the catalog and obtain an exact recovery plan rather than auto-dropping or blindly rerunning.

Concurrent index creation is not all-or-nothing across multiple tables. Track per-index success and validate validity/readiness/definition after each command. Session SET timeouts in one session do not configure a new pooled connection; document the execution/session assumption and reset session settings afterward. Recheck guards immediately before execution; allow an approved deployment lock/coordination window because preflight alone cannot exclude every concurrent DDL race.

An ordinary transactional CREATE INDEX alternative is a different lock/availability choice and must not be silently substituted. Do not promise workload benefits from syntax or fixture tests alone.

## Policy consolidation

Compare exact role/kind/command/USING/WITH CHECK shapes and applicable role paths. Lock relevant relations in deterministic order during a transactional migration; set bounded lock/statement timeouts and fail closed on canonical/candidate mismatch. Keep one equivalent canonical policy; remove only enumerated exact duplicates. Never broaden predicates, replace an active-operator EXISTS check with true, change ACLs or collapse distinct executor/restrictive policies.

Snapshot protected metadata before/after and prove the only policy delta is the approved retirement set. A replay may skip already-absent retirement names only if exact canonical survivors and protected boundaries remain. Preserve historical installer receipts, and add an explicit successor expectation to future exact comparators. Guard deployment sequencing against legacy scripts reintroducing names.

## Local rehearsal and delivery

Use a disposable PostgreSQL cluster with no TCP listener, an allocated private socket, stripped provider/DB/signing environment and synthetic source/auth fixtures. Load only the accepted prerequisites and exact approved bundle; never clone production rows. Record PostgreSQL major/minor and disclose any mismatch from production. Bound queries and stop/remove the cluster in finally, reporting cleanup failure.

Test success, replay, malformed/colliding preconditions, transactional rollback, each concurrent index's independent outcome, function metadata invariance, policy equivalence, RLS/ACL/native sealing and behavior such as immutable audit rejection. Keep named counts attributable to executed assertions, not inferred coverage. Do not overclaim real HTTP/session/provider/device proof from SQL fixtures.

Compute function-body fingerprints from the exact stored-source representation and accepted SQL; never invent or infer hash values. Prefer exact pg_get_expr output to removing all whitespace, which can hide a changed quoted literal. Use actual catalog type names when qualifying them (`pg_catalog.int4`, `int8`, `bool`), not SQL aliases such as `pg_catalog.integer`. COALESCE is a SQL special form, not a schema-qualified callable.

Require negative tests to match the intended guard/permission diagnostic, not just a nonzero exit; a syntax error is not proof a security guard worked. Distinguish psql scalar booleans (`t`/`f`) from JSON output. Preserve earlier failed attempts, fix their cause and rerun the final exact artifact in a fresh disposable cluster.

Deliver the SQL files, execution/rehearsal notes and exact hashes. State clearly that they are not applied, not operational certification, and require a separately approved production payload and coordinated schema/backup/readiness expectations. Do not create a production automation, commit/push source or activate services merely because artifacts were prepared.
