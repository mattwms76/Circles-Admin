**Author:** Grok.

# DB-PERF-05 — unused-index review process

## Status

**Decision blocked.** `DB-PERF-05` reported **98 unused-index advisor observations** during the historical audit window, 2026-10-27 11:09Z–11:14Z. That is an advisor count from a prior, bounded read-only observation; it is not a new query, a current scan count, or evidence that any of the 98 indexes is redundant.

This repository now has `scripts/review-unused-indexes.py`, a standard-library-only offline triage tool. It reads an already saved, normalized JSON catalog and writes only one of two decisions for each index:

- `keep` — protected, insufficiently evidenced, or otherwise not eligible for manual examination;
- `needs_review` — a non-protected zero-scan observation whose complete, recorded process gates have all passed.

The tool never generates an operational statement, never connects to PostgreSQL, and records `database_execution: false`, `ddl_emitted: false`, and `automatic_removals: 0` in every result. `needs_review` is not permission to make an operational change.

## Inputs and bounds

The command accepts a bounded JSON file only:

```sh
python3 scripts/review-unused-indexes.py \
  --input /approved/private/saved-index-catalog.json \
  --output /approved/private/unused-index-review.json
```

The saved file is rejected when it exceeds 4 MiB, any of `indexes`, `foreign_keys`, `constraint_dependencies`, or `stats` is not an array, or any such collection exceeds 1,000 rows. It must set `capture.complete` to `true` only after the capture owner has established that all four inventories are complete. A partial/capped catalog is fail-closed.

Each index record uses only catalog metadata:

```json
{
  "index_oid": "12345",
  "schema_name": "app",
  "table_name": "orders",
  "index_name": "orders_customer_created_idx",
  "key_attnums": [3, 5],
  "is_primary": false,
  "is_unique": false,
  "is_valid": true,
  "is_ready": true,
  "is_replica_identity": false,
  "is_live": true
}
```

The other inventories use `index_oid`; foreign keys also supply `schema_name`, `table_name`, and ordered `key_attnums`; usage rows supply `index_oid` and non-negative `idx_scan`. No table rows, query text, credentials, account information, or provider data is needed or accepted by the decision logic.

## Mandatory gates before a zero-scan observation is reviewable

`review_context` is mandatory and must contain the following recorded evidence. Any malformed, absent, or inconsistent item makes every otherwise unprotected zero-scan record `keep`.

1. A baseline reference and timestamp.
2. A statistics-reset reference and timestamp known to precede the baseline and observation start.
3. A non-empty, chronologically valid observation window explicitly marked representative.
4. A representative-workload reference explicitly marked representative.
5. An explicit reviewer decision: `keep` or `review`, plus its reference. `keep` retains every index even if zero scans are observed.
6. A known rollback reference with `known: true`.

The saved historical statistic `stats_reset` timestamp alone does not meet these gates. In particular, the audit did not replay a representative workload, establish the reset baseline for future removal decisions, inspect production plans, or obtain an approved rollback plan.

## Mandatory protections

A zero scan count is ignored and the index stays `keep` when it is any of the following:

- a primary or unique index;
- an index referenced by a constraint catalog dependency;
- an index whose leading key columns cover a child-side foreign key;
- the configured replica-identity index;
- invalid, not ready, not live, or missing any of those status values;
- missing/ambiguous usage statistics or unknown key-column metadata.

The foreign-key rule is deliberately conservative: an index whose first key columns match a child FK is protected even if later columns differ. A later, human-led performance study can determine whether another supported index renders it redundant; this tool does not do so.

## Optional static catalog template

A separate owner may request a static, read-only capture template without making any database call:

```sh
python3 scripts/review-unused-indexes.py \
  --emit-read-only-query-template /approved/private/catalog-capture.sql
```

The generated template has four `SELECT` statements, each constrained by `LIMIT 1000`, for index metadata, child foreign keys, constraint dependencies, and index statistics plus reset time. It is a reference artifact only. This script never executes it. A result returned at its cap must remain incomplete unless a separately approved capture process paginates and records completion before setting `capture.complete: true`.

## Safe decision workflow

1. A data owner captures bounded catalog/stats metadata through an independently approved read-only path and saves it outside the repository.
2. The owner establishes and records a fresh post-reset baseline, a representative observation period, and workload coverage; a historical advisor notice cannot substitute.
3. Run the offline analyzer. Treat every `keep` as closed for this process. Treat a `needs_review` result as a work item only.
4. For each work item, a PostgreSQL/data owner reviews actual dependencies, rare/periodic workloads, application query shapes, write cost, table size, replication/restore implications, and source-contract effects.
5. If a separate performance change is justified, obtain explicit performance/data-owner approval, a tested rollback/backup plan, and an exact payload/rehearsal appropriate to the target PostgreSQL version before proposing it. Preserve the original source snapshots and approved installer.

No document or result produced by this process authorizes a production change. It reduces the operational gap by preserving catalog dependencies and requiring evidence before manual review, rather than pretending the 98 historical notices are safe actions.

## Focused synthetic verification

Credential-free fixtures live in `fixtures/security-unused-index-review-20261027/`. Run:

```sh
python3 scripts/review-unused-indexes.test.py
```

The test suite proves that zero-scan primary, unique, child-FK-leading, constraint-backed, replica-identity, and invalid indexes remain `keep`; a fully gated ordinary zero-scan index becomes only `needs_review`; and a missing statistics-reset record fails closed. It also verifies that the emitted catalog template is bounded and contains no index-changing statement. These are source-level synthetic results, not live PostgreSQL, workload, or PostgreSQL 17 certification.
