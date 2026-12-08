**Author:** Grok.

# Interpret catalog findings before recommending changes

## Search-path warnings

Inspect exact routine identity/signature, `prosecdef`, owner, `proconfig`, body, EXECUTE ACL, schema USAGE/CREATE and actual trigger wiring. Do not equate an unset search path with proven SECURITY DEFINER exploitation.

For an invoker trigger that only raises an exception, there may be no name-resolution primitive. For a trigger calling an unqualified built-in, assess whether its caller can create a shadow callable in a schema explicitly placed before `pg_catalog`. An implicitly searched `pg_catalog` normally precedes ordinary path entries; avoid overstating exploitability. Check function-local versus role/database/session settings separately. Never claim the inspector's `current_setting('search_path')` is the runtime connection's path.

A fixed `pg_catalog` path is often adequate for built-in-only helpers. Preserve invocation mode, signature, owner, ACL and trigger behavior. Propose a separately approved additive migration, not a rewritten applied bundle. Check temporary-schema/name-resolution considerations for definer functions and schema-qualify every application relation.

## RLS with no policies

No applicable policy normally means deny by default. With ENABLE/FORCE RLS and revoked runtime/API ACLs, a function-only private identity/session table can intentionally have zero policies. Verify the fixed helpers' owner/BYPASSRLS design and explicit execution ACLs. Distinguish owner/superuser/BYPASSRLS behavior from regular callers; FORCE RLS does not make BYPASSRLS principals ordinary callers.

Never add permissive policies merely to clear a lint. Schema USAGE is not table access; table ACL is not API actor authorization; an advisor's EXTERNAL label is not proof that browser clients can read the object. A trusted server runtime may deliberately have all-row policies while end-user isolation is enforced in serialized resource-authorized APIs.

## Multiple permissive policies

Resolve applicable roles, role inheritance, PUBLIC, command-specific policies and ALL. For each effective command, permissive predicates combine with OR; restrictive predicates combine with AND, subject to an applicable permissive policy. Inspect USING and WITH CHECK separately, including omitted-check fallback to USING. A policy does not grant SQL table/column privileges.

For exact duplicates, `A OR A = A` makes one same-role/same-command survivor a candidate, not automatic authorization to drop its sibling. Different predicates must retain the full OR behavior; an AND rewrite narrows semantics, and a true rewrite broadens them. Preserve restrictive policies, distinct executor roles, actor-status/current-role checks, immutable audit behavior and protected-column/resource boundaries.

Readiness checkers, migration generators, replay preflights, tests, backups and catalog manifests can depend on policy names/counts. Plan their reviewed post-migration contract updates without rewriting accepted installation history. A no-change comparator must consume the explicitly approved successor expectation, not hide the delta.

Estimate benefits conservatively: constant-true duplicate SELECTs often have tiny overhead; expensive duplicate subqueries are better review targets. Query planners can simplify expressions. No speedup is proven without measured representative traffic and safe workload evidence.

The bundled analyzer finds structural combinations for named roles plus PUBLIC expansion to observed names. It expands ALL and retains exact predicates, but does not resolve inherited-role paths or prove SQL equivalence for differently formatted expressions. Treat results as candidates for manual review.

## Foreign-key index notices

Read the FK's child columns in order, referenced parent, ON DELETE/UPDATE behavior, validation state and existing leading-column index coverage. A primary/unique parent index does not supply a child-side FK index. Indexes can help joins and parent deletion/update checks, but add write/storage overhead. Do not add redundant indexes or index a tiny singleton solely to clear a notice.

NULL-heavy optional FK indexes may warrant a partial design only after proving the FK/query planner can use it; otherwise prefer a conventional compatible index. Account for concurrency, deployment transaction restrictions, lock budgets, disk space and backup/manifest parity in a separate authorized migration plan.

## Unused indexes, missing primary keys and NOT VALID

Zero scan counts are historical statistics, not proof of uselessness. Record stats reset and workload window, consider new deployments and rare operations, and retain constraint-backed/contract-required indexes unless a reviewed replacement exists. Do not reset statistics or run maintenance while auditing.

No PRIMARY KEY does not mean no UNIQUE constraint. Inspect nullability, composite uniqueness, idempotency, replication and ORM needs before proposing a key.

NOT VALID constraints can protect future writes without certifying historical rows. Do not claim a legacy violation or valid population from metadata. A separately scoped aggregate-only integrity check is different from content browsing, record repair or validation DDL.

## Cleanup and retention

Parallel/public/private schemas are not disposable because the current app selects one model. Identify consumers, jobs, dependencies, retention policies and backup/restore coverage first. Never infer test accounts from names/emails or turn approximate table statistics into exact counts. Do not delete sessions, media, mappings or immutable audit evidence without a specific reviewed scope and new approval.
