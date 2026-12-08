**Author:** Grok.

# Production activation readiness — 30 October 2026

## Scope and decision

This is a **read-only activation preflight** for GitHub release commit [`71af872`](https://github.com/mattwms76/Circles-Admin/commit/71af872d9088af4f0b0266965e4b9fa9e4c16757). It verifies source, CI, managed-service configuration, and safe project-status evidence only.

No production database query, DDL, source-record access, secret write, provider/account change, deployment, feature-flag change, or publication was performed. This document does not authorize those actions.

**Current decision: hold production activation.** The release is source/CI validated, but its live identity, database, secret, origin, deployment, and real-account gates remain open.

## Verified evidence

| Area                        | Evidence                                                                                                   | Result                                                                                                                                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub release branch       | Private `mattwms76/Circles-Admin` `main` at `71af872`                                                      | Clean and synchronized at the reviewed release SHA                                                                                                                                           |
| Exact-source CI             | [Security validation run 41070056795](https://github.com/mattwms76/Circles-Admin/actions/runs/41070056795) | Passed for `71af872`: locked install, all typechecks, complete credential-free tests, formatting, build, production-only smoke, audit, OCI SBOM/provenance, and non-root/no-network liveness |
| Source production smoke     | `scripts/verify-production-runtime.py`                                                                     | Passed without database configuration; establishes package/runtime and HTTP-policy smoke evidence only                                                                                       |
| Dependency audit            | `pnpm audit --prod=false --json`                                                                           | Zero advisories across all severities                                                                                                                                                        |
| Supabase service status     | Authorized read-only project status check for Circles                                                      | `ACTIVE_HEALTHY`, PostgreSQL 17.11; this is service-health evidence, not catalog/RLS/identity readiness proof                                                                                |
| Managed service declaration | Managed config declares `Dockerfile`, `/api/health`, server capability, and port 3000                      | Deployment shape is declared, but publication is disabled and no secrets are declared                                                                                                        |

## Current blockers and owners

| Activation gate                    | Required action                                                                                                                                                                                                              | Owner / approver                                  | Current state                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| Fresh catalog and readiness review | Confirm the historical base-install receipt, role attributes, ACL/RLS, expected contract, and whether later branch-reported additions exist. Use bounded, owner-authorized inspection only.                                  | Database owner                                    | Open; historical/branch reports are not current proof |
| SQL payload governance             | Preserve the recorded base install; **do not rerun it**. Any successor migration or optional prepared SQL needs exact-payload review, fresh hash, approval, rollback plan, and required transactional/autocommit conditions. | Database owner + release owner                    | Open                                                  |
| Runtime secret                     | Set and rotate only the dedicated restricted runtime credential through approved secret management. Do not use owner, mobile-runtime, service-role, or browser credentials.                                                  | Deployment/secret-management owner                | Not configured in the managed service preflight       |
| HTTPS origin and transport         | Configure the exact approved HTTPS frontend origin, ingress TLS, and reviewed HSTS/edge behavior.                                                                                                                            | Deployment owner                                  | No approved public origin or deployment URL recorded  |
| First owner and identity mapping   | Provision exactly one approved existing-source owner using the schema-owner-only flow; map an approved existing Supabase Auth identity to an existing operator.                                                              | Database owner + identity/security owner          | Open; no first-owner or mapping proof                 |
| MFA and provider session           | Have the real administrator enroll/verify TOTP where required and validate provider/session revocation.                                                                                                                      | Identity/security owner + authorized operator     | Open; no real-account evidence                        |
| Deploy/restart                     | Release the approved container through the approved route, then validate public ingress and `/api/health` / `/api/ready`. Treat readiness as bounded connectivity only.                                                      | Deployment owner                                  | Not deployed; auto-publish is disabled                |
| Real-account authorization         | Verify provisioned and unprovisioned outcomes, exact origin/cookie behavior, current metadata readiness, circle-role authority, retry-safe native operations, and logout revocation.                                         | Authorized test operator + security owner         | Open                                                  |
| Mobile/native feature activation   | Coordinate any app-bound native successor and mobile reader with the app owner. Evaluate feature flags only after catalog, app, and real-resource checks pass. `reportThreshold` remains unavailable.                        | Database owner + mobile/app owner + release owner | Open; no flags enabled                                |

## Required activation order

1. **Release approval:** retain the successful exact-source CI/artifact evidence for `71af872`; perform no production action from a source receipt alone.
2. **Catalog proof:** database owner runs a fresh, bounded readiness/catalog inspection. Preserve the historical base-install receipt and do not rerun its already-recorded installer.
3. **Approved configuration:** secret-management/deployment owner configures the dedicated runtime DSN, exact HTTPS origin, TLS/CA requirements, and any approved ingress policy.
4. **Identity bootstrap:** database/identity owners provision one approved initial owner, existing operator mapping, and real-user MFA/provider-session conditions.
5. **Deployment:** deploy or restart only through the approved production route. Confirm ingress/liveness and limited connectivity readiness.
6. **Live acceptance:** run real-account denial, authorization, native-operation, retry, and logout-revocation checks. Coordinate mobile/native successors before enabling any feature toggle.
7. **Closure:** record the deployment URL, real evidence, remaining limitations, and only then revise the open activation TODOs.

## Managed deployment and GitHub boundary

The managed web-service configuration currently declares a container deployment (`Dockerfile`, `/api/health`) but has `auto_publish: false` and no configured secrets. The managed project remains in a Circles Admin-managed repository mode; pushing to GitHub is a release-record synchronization, not a service deployment or canonical-repository switch.

A production publication therefore requires a separate approved publication action from the managed deployment workflow, or a separately confirmed canonical-repository transfer. Neither was requested or performed here.

## Conditions that must not be claimed as complete

Do not claim any of the following based on this preflight:

- current production catalog parity, branch-reported foreign-key indexes, handoffs, reader, provider links, or runtime password;
- configured production DSN, public origin, TLS/HSTS, running deployment, or successful `/api/ready` in production;
- first-owner/operator/Auth mapping, MFA, provider session, real browser/device login, or actual circle-resource authorization;
- native-write activation, mobile feature enforcement, `reportThreshold` enforcement, full operational parity, or public publication.

See `docs/production-activation.md`, `docs/supabase-admin-security.md`, `README.md`, and `TODO.md` for the source contracts and the retained historical receipts.
