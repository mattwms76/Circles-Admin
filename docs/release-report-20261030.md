**Author:** Grok.

# Circles Admin — Release Report

**Report date:** 30 October 2026
**Repository:** [`mattwms76/Circles-Admin`](https://github.com/mattwms76/Circles-Admin) (private)
**Default branch:** `main`
**Release source commit:** [`71af872d9088af4f0b0266965e4b9fa9e4c16757`](https://github.com/mattwms76/Circles-Admin/commit/71af872d9088af4f0b0266965e4b9fa9e4c16757) — `Sync managed cleanup to GitHub`

## Executive summary

The GitHub release branch is synchronized, clean, and validated at the source/CI/container-policy level. The current release adds bounded codebase cleanup, stricter quality gates, and a secure CI workflow that now validates production source, tests, rehearsal scripts, credential-free Python contracts, dependency advisories, OCI attestations, and non-root container liveness.

The release is **not an operational-production certification**. No production database connection, DDL, source record, runtime secret, operator, MFA/provider session, mobile deployment, or public website publication was changed or asserted by this report.

## Repository and GitHub Actions status

| Item                         | Result                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| GitHub branch                | `main` at `71af872d9088af4f0b0266965e4b9fa9e4c16757`                                                       |
| Local checkout               | Clean and synchronized with `origin/main` at the same SHA                                                  |
| Repository access            | Private repository; administrative access confirmed for this audit                                         |
| Latest exact-source workflow | [Security validation run 41070056795](https://github.com/mattwms76/Circles-Admin/actions/runs/41070056795) |
| Workflow result              | **Success** — completed in 3 minutes 46 seconds                                                            |
| Workflow job                 | `Validate source and container policy`                                                                     |

The exact-source GitHub Actions workflow passed locked dependency installation, all strict TypeScript checks, the complete credential-free test suite, formatting, production build, production-only smoke validation, dependency audit, OCI SBOM/provenance creation and validation, and non-root/no-network container liveness.

## Final production smoke test

The credential-free command below completed successfully against the built release:

```bash
python3 scripts/verify-production-runtime.py --output /tmp/circles-production-smoke-20261030-final
```

It confirmed all of the following without a database configuration:

- package-manager version matches the source declaration;
- frozen production-only installation succeeds;
- development packages (`vite`, `vitest`, `@vitejs/plugin-react`, `@tailwindcss/vite`) are absent from the production runtime;
- the copied production server starts and serves unauthenticated liveness;
- runtime remains database-unconfigured and a private schema route remains unauthorized;
- the route manifest is valid JSON and declares eleven routes;
- production HTML bootstraps successfully;
- CSP, `nosniff`, and cross-site Preview framing controls retain their intended behavior.

This is a runtime smoke test, not a live database, provider, browser, native-device, or production-deployment test.

## Dependency audit

A full dependency audit was run with:

```bash
pnpm audit --prod=false --json
```

| Severity      | Advisory count |
| ------------- | -------------: |
| Informational |              0 |
| Low           |              0 |
| Moderate      |              0 |
| High          |              0 |
| Critical      |              0 |
| **Total**     |          **0** |

## Codebase cleanup delivered

Release commit `71af872` is a bounded 30-file synchronization containing **167 insertions and 104 deletions**. It preserves application behavior, authorization boundaries, live/demo separation, prepared SQL, fixtures, certificates, and compatibility helpers that remain covered by tests or tooling.

### Removed or simplified safely

- Removed only artifacts proven unreachable from runtime, tests, and retained compatibility contracts:
  - `drizzle/relations.ts`;
  - `shared/types.ts` and `shared/_core/errors.ts`;
  - the obsolete `client/public/.gitkeep`.
- Added `client/public/robots.txt` to explicitly deny crawler indexing for this private administrative console.
- Removed the unused `@assets` alias from both Vite and Vitest while preserving the active `@` and `@shared` aliases.
- Added `.gitignore` protection for locally generated audit and OCI evidence (`pnpm-audit.json`, `circles-admin.oci.tar`, and `oci-layout/`).

### Consolidated client behavior without changing contracts

- Added `client/src/admin/request-errors.ts` for the shared browser abort-error detector and safe unknown-error message fallback.
- Replaced duplicate local implementations in the data workspace, server-paginated control pages, and review-handoff panel.
- Added focused regression coverage in `server/admin/request-errors.test.ts`.
- Replaced an unnecessary `any` cast in the dialog IME composition guard with the typed browser property.

### Improved type safety and maintainability

- Added strict TypeScript projects for test code and standalone rehearsal scripts:
  - `tsconfig.tests.json`;
  - `tsconfig.scripts.json`.
- Added package commands:

  ```bash
  pnpm check:tests
  pnpm check:scripts
  pnpm check:all
  pnpm test:python
  pnpm test:all
  ```

- Corrected strict typing in test fixtures and rehearsal scripts rather than suppressing new checks. This includes generic query fixtures, explicit generated-schema index types, non-optional synthetic identity values, removal of unused declarations, and a meaningful owner-membership assertion in the parity rehearsal.
- Updated the README to document all new maintenance commands.
- Clarified that audit-export, review-handoff, and saved-view parent handoff instructions are historical integration records; the current source already mounts/registers those features. Their live-provider and deployment gates remain separate.

## Security hardening summary

The current release includes the following hardening chain:

| Commit                                                                                                  | Delivered hardening                                                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [`943b3a1`](https://github.com/mattwms76/Circles-Admin/commit/943b3a1943e099dea9d4a69e4088afa7c1a4ef00) | Prepared guarded FK-index proposals and strengthened CI Corepack/security documentation boundaries.                                             |
| [`1c10524`](https://github.com/mattwms76/Circles-Admin/commit/1c10524f1fab2fd6019b3f1b163c97cf411edf16) | Repaired pinned Corepack/pnpm activation in the Docker build stage and retained required validations even when evidence upload is non-blocking. |
| [`57bc31e`](https://github.com/mattwms76/Circles-Admin/commit/57bc31ec6feb720cf03283418dcbfc8e8bba2027) | Recorded the earlier successful exact-source GitHub security checkpoint without rewriting history.                                              |
| [`f617cde`](https://github.com/mattwms76/Circles-Admin/commit/f617cdeb8d8b19a5d0b631ea3c45274ba6d2853d) | Repaired the local-only owner-covering FK-index rehearsal bootstrap.                                                                            |
| [`71af872`](https://github.com/mattwms76/Circles-Admin/commit/71af872d9088af4f0b0266965e4b9fa9e4c16757) | Extends the complete credential-free CI/type/test gates and synchronizes the cleanup to GitHub.                                                 |

### Current workflow controls

The security workflow and its checked policy script enforce:

- least-privilege, read-only GitHub Actions permissions;
- full-SHA action pinning;
- Node `22.14.0`, pinned `pnpm@10.34.5`, Corepack activation, and frozen-lockfile installation;
- rejection of an insecure Corepack integrity-key bypass;
- strict source, test, and rehearsal-script TypeScript checks;
- Vitest plus credential-free Python contracts;
- zero-advisory dependency audit;
- digest-pinned four-stage container build with no database configuration at build time;
- OCI descriptor integrity, SPDX SBOM, and SLSA provenance assertions;
- non-root UID/GID `10001` runtime, read-only filesystem, no-network liveness check, and required health response;
- a policy checker that protects the above controls from accidental workflow/Dockerfile regression.

The source also preserves cookies-only privileged authentication, session-revocation behavior, rate limiting, CSP/nosniff/referrer/permissions policy checks, current transaction-bound authority checks, and prepared-only database security successors. Those controls are source and CI evidence, not proof of live-provider activation.

## Verification results

| Verification                              | Result                                                                                                                                                     |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                       | Passed                                                                                                                                                     |
| `pnpm check:all`                          | Passed: production source, Vitest files, and rehearsal scripts                                                                                             |
| `pnpm test:all`                           | Passed: **54 Vitest files / 410 tests**, 5 Python unused-index tests, 26 reusable audit-skill tests, and the static security-policy consolidation contract |
| `pnpm build`                              | Passed                                                                                                                                                     |
| `node scripts/check-release-security.mjs` | Passed                                                                                                                                                     |
| `git diff --check`                        | Passed                                                                                                                                                     |
| Production smoke test                     | Passed, credential-free and database-unconfigured                                                                                                          |
| Full dependency audit                     | Passed, zero advisories                                                                                                                                    |
| Exact-source GitHub Actions validation    | Passed: run `41070056795`                                                                                                                                  |

## Fixed TODOs and release status

### Completed source and prepared-work outcomes

- The five 30 October managed-codebase maintenance outcomes are recorded complete in `TODO.md`: bounded dead-artifact removal, shared client request-error handling, expanded test/type commands, CI integration, documentation/alias/artifact cleanup, and full credential-free verification.
- The standalone cleanup, private-circle metadata boundary, accepted app re-pin, read-only database audit/prepared maintenance artifacts, and the previously documented exact approved base-install receipt remain recorded as completed source or historical-receipt work.
- In the named 29-item security remediation checklist, **26 source/prepared-control entries are checked complete**. They include dependency remediation, cookie/origin/session protections, logging/error hardening, container policy, prepared validation/drift safeguards, and least-privileged CI controls.
- The exact-source GitHub checkpoint is now current: run `41070056795` validates commit `71af872`, in addition to the earlier recorded successful run for `1c10524`.

### Explicitly open items — not fixed or claimed by this release

| Open area                                   | Reason it remains open                                                                                                                                                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production activation                       | Dedicated runtime secret verification, initial owner provisioning, approved identity mapping, MFA/provider-session proof, deployment, real-account activation, and mobile enforcement need separate authorization and execution. |
| Permanent website publication               | The managed project remains unpublished; no public URL, production runtime-secret handoff, or publication claim is made here.                                                                                                    |
| Prepared FK-index candidates (`DB-PERF-03`) | Owner/workload coordination, current catalog verification, backup/readiness agreements, and an approved autocommit path are still required. No workload gain is claimed.                                                         |
| Unused-index review (`DB-PERF-05`)          | The bounded review forbids automatic deletion; dependency and workload evidence remain required for any removal decision.                                                                                                        |
| Publish-receipt key design (`DB-DESIGN-06`) | Requires compatibility review with the current nullability/consumer contract and separate owner/live-change approval.                                                                                                            |
| Final integrated operational review         | Remains open until all owner, provider, workload, and production evidence is genuinely available.                                                                                                                                |

Prepared SQL, disposable PostgreSQL rehearsals, historical installation receipts, and branch-reported later installation history must not be treated as current provider/database evidence. The activation runbook explicitly states that the console is not operationally certified until the open live checks are completed.

## Release conclusion

**Source-release decision:** The codebase is clean, synchronized to GitHub, dependency-audit clean, smoke-tested without credentials, and successfully validated by the exact-source GitHub security workflow.

**Operational-release decision:** Do not represent this release as production-activated or operationally certified. The next release gate is an owner-authorized activation process covering current catalog/readiness evidence, dedicated runtime secret handling, first-owner and MFA/provider validation, real account/resource authorization, and approved deployment/mobile-enforcement verification.

## Evidence sources

- `README.md`
- `TODO.md`
- `.github/workflows/security.yml`
- `scripts/check-release-security.mjs`
- `Dockerfile`
- `docs/production-activation.md`
- `docs/supabase-admin-security.md`
- GitHub Actions run `41070056795`
- Local credential-free production smoke and dependency-audit outputs generated on 30 October 2026
