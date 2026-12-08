**Author:** Grok.

# Security scan and release-validation triggers — 31 October 2026

## Scope

This record covers the current Circles Admin GitHub source before the validation-trigger configuration change. It does not query production application data, database schemas, provider accounts, or deployment secrets, and it does not authorize a deployment.

## Scan results

| Check                                              | Result                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full dependency audit                              | `pnpm audit --prod=false --json`: zero advisories                                                                                                                                                                                                                                        |
| Production dependency audit                        | `pnpm audit --prod --json`: zero advisories                                                                                                                                                                                                                                              |
| Release-policy verifier                            | `node scripts/check-release-security.mjs`: passed                                                                                                                                                                                                                                        |
| Strict TypeScript                                  | `pnpm check:all`: passed                                                                                                                                                                                                                                                                 |
| Credential-free regression suite                   | `pnpm test:all`: passed — 54 Vitest files / 410 tests, plus 31 Python checks and the static policy contract                                                                                                                                                                              |
| Production build                                   | `pnpm build`: passed                                                                                                                                                                                                                                                                     |
| Formatter and Git diff hygiene                     | `pnpm format:check` and `git diff --check`: passed                                                                                                                                                                                                                                       |
| High-confidence tracked-source credential patterns | One match was reviewed: a negative-test fixture constructed from the placeholder words `sb`, `secret`, `never`, `expose`, `this`, and `fixture`. It is not a configured credential and the literal was changed to avoid false secret-scanner alerts while preserving the rejection test. |

GitHub dependency-alert, code-scanning, and secret-scanning endpoints returned `403` for the available credential. Their server-side alert state is therefore unknown from this scan; zero local dependency-audit advisories must not be presented as proof that GitHub alerting is enabled or clear.

## Validation-only CI/CD trigger contract

The versioned Security validation workflow is configured for:

- pull requests targeting `main`;
- pushes to `main`;
- release-candidate tags matching `v*-rc.*`;
- explicit manual dispatch.

Each trigger executes the same validation-only process: frozen dependency installation, repository policy checks, strict TypeScript, credential-free tests, formatting, production build, dependency audit, OCI SBOM/provenance assertions, non-root container validation, and no-network liveness. Evidence artifacts are short-lived.

The workflow retains root and job permissions of `contents: read`. It is forbidden from using `pull_request_target`, `release`, `workflow_run`, scheduled triggers, secret references, OIDC write access, deployment, publication, or provider-specific credentials. `scripts/check-release-security.mjs` enforces these restrictions.

## Deliberate deployment boundary

No staging or production deployment step was configured. A real deployment must wait for a separately approved provider/target, protected environment and approval policy, restricted runtime secret management, approved HTTPS origin/TLS configuration, fresh owner-authorized catalog/readiness proof, initial-owner and MFA/provider-session readiness, and real-account acceptance checks. See `docs/production-activation-readiness-20261030.md` for the activation order.
