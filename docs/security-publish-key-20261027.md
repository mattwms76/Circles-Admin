**Author:** Grok.

# Publish receipt primary-key decision runbook — 2026-10-27

## Scope and current disposition

This document addresses **DB-DESIGN-06** only. The audit classified it as informational hardening: `circles_publish."postPublishReceipts"` lacks a primary key, but the saved catalog evidence shows a validated business uniqueness contract. It is **not** evidence of duplicate receipts or broken publish idempotency.

No production or live database was accessed or changed. No application source, publish pipeline, roles, grants, RLS policy, table content, consumer, provider, account, credential, runtime option, or deployment was changed. The approved installer remains outside this work; its required SHA-256 is:

```text
db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5
```

## What the saved catalog does and does not prove

The 2026-10-27 saved audit evidence establishes the following facts:

- The target is `circles_publish."postPublishReceipts"`, is postgres-owned, and had RLS enabled and forced with three `circles_app_runtime` policies.
- The table had no primary key at observation time.
- `UNIQUE ("actorId", "operationId")` was validated. The saved narrative also records validated foreign keys to source users/posts and validated operation-ID/payload-hash checks.
- `post_publish_receipts_post_idx` was an observed non-primary index notice; it is unrelated to the business unique key.

The audit explicitly says nullability, application usage, downstream replication/ORM requirements, and publish consumers were not fully assessed. The saved selected-model column and index inventories do not include this outside-model schema, so they cannot certify that `"actorId"` and `"operationId"` are `NOT NULL`, identify the business unique index name/shape, or prove that no consumer relies on the existing constraint identity.

## Prepared artifact

`integration/prepared-security-20261027/007_publish_receipt_primary_key.sql` is **PREPARED ONLY**. It opens a `READ ONLY` transaction, uses catalog metadata plus a single aggregate-only receipt query, returns one decision row, and rolls back. It has no persistent DDL or DML.

The preflight checks only these bounded facts:

1. The exact table, postgres owner, forced RLS, and three-policy boundary remain present.
2. There is no existing primary key and exactly one immediate, validated `UNIQUE ("actorId", "operationId")` exists.
3. Both business-key columns are catalog `NOT NULL` and the unique backing index is a valid, ready, full, non-expression btree over those two columns.
4. Aggregate-only counts show no null business-key values and no duplicate complete business keys. It returns counts only, never receipt IDs, payloads, hashes, or row values.
5. Any foreign key whose referenced key is the exact business key is counted for owner review.

The result is deliberately an owner decision, not activation. A missing column/table causes the read-only query to fail before any possible change; all other unsafe states return a `blocked:` decision.

## Why `USING INDEX` is not the prepared route

The validated business unique constraint has its own backing index. PostgreSQL rejects `ALTER TABLE ... ADD PRIMARY KEY USING INDEX ...` when the nominated index is already associated with a `UNIQUE` constraint. Replacing or dropping the unique constraint could break inbound foreign keys, ORM introspection, replication configuration, named-constraint consumers, or publish code; none of those contracts was reviewed here.

Accordingly, this work does **not** create a synthetic key, does **not** guess an auto-generated/default ID, does **not** replace the unique constraint, and does **not** emit executable primary-key DDL. If the owner later confirms that a formal primary key is required, a distinct reviewed migration may consider a new primary key over the same two proven-`NOT NULL` business columns while retaining the existing `UNIQUE` constraint. That would intentionally add a redundant physical index and needs an explicit compatibility, lock-window, and rollback decision.

## Required gates before any successor DDL

All of the following remain open:

1. The publish-workflow owner must decide whether a formal primary key is required for the actual replication, ORM, consumer, and retention contracts.
2. A separately approved metadata and aggregate-only production preflight must pass. It must be run by an authorized owner; this artifact was not run against a live database.
3. The owner must review all inbound foreign keys, replica-identity/publication configuration, generated client/ORM key assumptions, named-constraint/index references, and the write/retry/idempotency path.
4. If a change remains justified, a separate exact DDL proposal must preserve `UNIQUE ("actorId", "operationId")`, existing rows/business key values, RLS, policy/grant behavior, and receipt consumers. It must not add a synthetic/default-generated identifier without explicit consumer design.
5. That DDL must complete in a disposable PostgreSQL 17 rehearsal and receive a new maintenance/change approval. It is not an auto-run migration and is not covered by this runbook.
6. The owning team must define a lock/availability plan and exact post-change catalog/consumer validation. Any future rollback must remove only the newly approved primary-key constraint/index and retain the preexisting business `UNIQUE` constraint.

## Synthetic evidence boundary

`tests/integration/publish-receipt-key-preflight.fixture.sh` creates a private, Unix-socket-only temporary PostgreSQL cluster with synthetic rows. It verifies that the prepared artifact is deterministic and read-only, detects the constraint-backed-index decision, confirms PostgreSQL rejects direct `USING INDEX` adoption of that backing index, and blocks nullable business columns. It never reads a DSN or inherited database/provider/signing variables, never contacts an account or provider, and does not establish production compatibility. PostgreSQL 17 proof remains required unless and until the fixture is run with a PG17 binary.

The fixture passed on 2026-10-27 with a PostgreSQL 17.11 server binary and the installed PostgreSQL 16.15 `psql` client over a private Unix socket. This validates the prepared artifact's PostgreSQL 17 catalog syntax and the stated synthetic decision branches only. It does not validate a future primary-key DDL, production metadata, real receipt rows, publish consumers, replication, ORM behavior, or owner approval.
