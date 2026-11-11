# Settings security and high-load verification — 11 November 2026

## Result

All three scoped stress workloads passed without reproducing an application defect or a settings race-invariant failure. The integrated credential-free suite passed **532 Vitest tests across 59 files**, both Python suites (five and 26 tests), and the static policy contract. All three TypeScript configurations, formatting, release-security policy and production compilation passed. Full and production-only dependency audits each reported zero advisories. The isolated production-only smoke and the existing 11-check real PostgreSQL rehearsal also passed.

These are settings-specific source and disposable-fixture results, not a blanket security clearance or permission to deploy. A scoped local commit is prepared separately; no push, production database access, provider change or deployment is authorized by this record.

## Independent workload evidence

The quantities below are different measurement units and must not be summed into an end-to-end throughput or write total. Expected conflict and authorization rejections are passing protection, not test failures.

| Layer                                             | Accounted workload                                                                                             | Observed concurrency                                                                                           | Security result                                                                                                                                                                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real PostgreSQL / actual action service           | 1,664 settled attempts across 48 phases and 12 rounds                                                          | Admission levels 8/32/64; connection pools 4/16/32; peak admitted 64, peak active database clients 32          | 24 real committed winners, 1,432 protected 409 conflicts, 104 invalid-session 401 and 104 stored-role 403; 388 real `40001` errors mapped to 409. All settings/audit invariants passed.                                                                     |
| Real loopback HTTP / actual Express routes        | 2,144 started, settled and asserted TCP requests                                                               | 32/64-worker mixed and explicitly gated batches; peak HTTP and synthetic-service in-flight 64                  | Origin/marker/content-type/auth/payload/request-ID guards, safe CORS/no-store, conflict forwarding and error sanitization passed. Authentication and mutation dependencies were mocked; 246 synthetic mutations are not real database commits.              |
| Actual React hooks / rendered Operations in jsdom | 220 scenarios across four fixed seeds; 14,145 controlled events including 9,561 submits and 703 refresh clicks | One workspace at a time; peak outstanding mock requests 7 within a bound of 12; zero outstanding at completion | Duplicate admission, frozen controls, nine-field baseline preservation, clean refresh/dirty conflict/reset, normalized confirmation, all nine post-ack mismatch fields, unknown outcomes and old-generation isolation passed. Backend transport was mocked. |

The PostgreSQL workload alternates existing and absent singleton rows, ordinary and mixed unauthorized contention, stale baselines and identical/changed request-ID storms. Every honest winning burst commits one matching audit and retains its unique winning value. Rejected phases preserve the observed settings row, audit count and row version. Synthetic identities with distinct durable sessions exercise actual service session and stored-role SQL checks through a restricted non-superuser runtime, not real provider login.

The HTTP workload returns and independently asserts expected 200/201/400/401/403/409/503 responses. Unsafe requests bypass authentication, pool and service admission; authentication/validation rejection bypasses mutation execution. Unexpected service errors are deliberately injected to verify sanitization. No real SQL/query/connect call is made in this layer. The frontend workload immediately accounts for every caller operation, including deliberate busy/cancellation/reconciliation/unknown-outcome rejection, rather than allowing unhandled promise failures to disappear.

## Repeatable tests and harness integration

The new tests are `server/admin/settings-load-ui.test.ts` and `server/admin/settings-load-http.test.ts`; the reusable local-only database runner is `scripts/stress-settings-concurrency.sh` / `.ts`. Existing application source, dependencies, lockfile and CI configuration are preserved by this testing work. The initial test-harness issues were corrected without changing application logic: toast isolation/selector handling, a launcher flag, and sandbox-specific output paths.

Reports default to unique writable OS-temporary directories. To retain portable UI/HTTP evidence outside the repository, set the artifact-only variable `CIRCLES_SETTINGS_LOAD_REPORT_DIR` while running the tests. It is not a database connection option and does not supply credentials. The portable rerun uses a neutral `/tmp` home with live credentials removed; the exact portable test source is typechecked again after the path correction.

```bash
pnpm check:all
pnpm test:all
pnpm format:check
node scripts/check-release-security.mjs
pnpm audit --prod=false --json
pnpm audit --prod --json
pnpm build

# Use a private artifact directory outside the checkout.
CIRCLES_SETTINGS_LOAD_REPORT_DIR=/absolute/private/evidence \
  pnpm exec vitest run server/admin/settings-load-ui.test.ts \
  server/admin/settings-load-http.test.ts \
  --maxWorkers=1 --no-file-parallelism --no-cache

# Engine tools must already exist; output must be a NEW directory.
bash scripts/stress-settings-concurrency.sh \
  --engine-bin /absolute/local/postgresql/bin \
  --output-dir /absolute/NEW-private-db-evidence
```

Actual verification commands retained only the required PATH/HOME/CI and optional artifact-output variable. Database runners clear ambient variables before importing application runtime, reject DSN options, create private Unix-socket clusters with TCP disabled, and close pools/shut down/delete their clusters in `finally`. Do not add a production connection string to either runner. HTTP listeners/agents/sockets and frontend mock operations are fully settled and cleaned up.

## Commit and deployment gates

High-confidence credential-pattern scanning of intended changes found no matches, without printing candidate values. This is limited pattern hygiene, not exhaustive secret detection or a fresh GitHub server-side secret-scanning result. Keep private metrics, engine packages, generated build outputs and credentials out of the commit. The exact staged tree, commit SHA and source-hash receipt are recorded by the local commit handoff rather than embedded into their own commit.

Use `settings-deployment-checklist.md` for separate approval, coordinated frontend/backend release, cached-client refresh, safe conflict reconciliation, restricted runtime credentials, fresh readiness/catalog checks, staging-account acceptance, monitoring and rollback. No migration is required for the settings precondition. Do not use a database-owner connection for runtime, and rotate the owner password exposed in chat through the authorized secret-management process.

## Limitations

The database is PostgreSQL **16.15**, not PostgreSQL 17, and exercises the exact four-table control-plane DDL subset with fixture grants/RLS, not the entire production security schema. HTTP authentication and mutation outcomes, and all frontend backend outcomes, are mocked. Combining three independent layers does not establish real frontend-to-provider-to-HTTP-to-database end-to-end behavior. Syntactically malformed JSON middleware, TLS/reverse proxy, browser CORS enforcement, native runtime and real provider/MFA sessions were not certified.

Local latency includes queuing, assertions, jsdom, seeded microtask delays and an intentional first-lock-holder timing gate. It is not production capacity, a deployment SLO or a denial-of-service resilience guarantee. Seeds fix inputs rather than OS/database scheduling. Value comparison still cannot detect an A→B→A edit history.

Hosted OCI/SBOM/provenance, non-root/read-only container and GitHub security gates were not executed here because no Docker/hosted CI deployment is authorized/available. Local verification uses Node 22.23.4; the existing workflow pins 22.14.0 and requires reviewed security/toolchain reconciliation before deployment. Separate cookie/logout issuance, cookie-shadowing, handoff and source-authorization audit findings remain outside this scoped race verification.
