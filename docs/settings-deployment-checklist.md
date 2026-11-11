# Settings race remediation: commit and deployment checklist

This checklist covers the settings draft, optimistic-write, cancellation and confirmation fixes described in `settings-remediation-20261111.md`, plus their repeatable security/load regressions. Preparing a local Git commit is authorized; pushing, tagging, publishing, changing production secrets, provisioning operators or modifying a production database is not. No migration is required for this settings change.

## Local commit preparation

- [ ] Review the complete staged diff, including the new draft/equality helpers, route/provider/DOM regressions, local-only PostgreSQL rehearsal/stress runners and documentation. Include only this task's changes; exclude private metrics, engine packages, generated assets, `.env` files and credentials.
- [ ] Pass the pinned frozen-lockfile installation, `pnpm check:all`, `pnpm test:all`, `pnpm format:check`, release-security policy, dependency audit and production build.
- [ ] Review the fixed-seed UI stress results, real loopback HTTP security/load results and real isolated PostgreSQL contention results. Verify zero unexpected outcomes, exactly one committed winner per shared-baseline burst, correct audit deltas, no false saved notices and complete cleanup. Expected 409 conflicts are passing protection, not availability errors.
- [ ] Verify staged-source credential patterns and preserve package/lockfile/CI configuration unless a separately reviewed change requires otherwise. Do not commit or reuse any credentials supplied in chat.
- [ ] Create a scoped local commit, capture its SHA/tree and confirm a clean working tree. A local commit does not imply a remote push, CI execution or deployment.

Suggested commit subject: `fix(settings): prevent stale overwrites and verify race safety under load`.

## Gates before staging or production

- [ ] Obtain separate approval for the target environment, exact commit/image digest, operator acceptance plan and deployment action. Confirm the approved HTTPS origin and coordinated server/frontend release.
- [ ] Rotate the database-owner password exposed in chat through the authorized Supabase secret-management process. Confirm completion without recording the password. Never configure that owner login, the mobile runtime credential, a Supabase service-role key or a browser publishable key as the panel's database credential.
- [ ] Configure a dedicated restricted `circles_admin_runtime` connection through deployment secret management with certificate-verified TLS, the correct app identity and exact `CIRCLES_ADMIN_FRONTEND_ORIGIN`. Keep all credentials server-only; inspect presence/role/readiness safely, not full connection strings.
- [ ] Freshly verify required schema, grants, FORCE RLS, append-only audit and durable-session authority using an owner-authorized read-only catalog check. Historical installation receipts are not current proof. Do not rerun installation bundles or invent a new migration for these settings fixes.
- [ ] Execute the existing GitHub security workflow for the exact reviewed commit after separately approved push. Require type/tests/format/audit/build plus OCI SBOM/provenance, non-root/read-only container and network-disabled liveness checks. Local source tests do not certify container or hosted CI gates.
- [ ] Reconcile the reviewed runtime/toolchain baseline: local verification uses Node 22.23.4 and pnpm 10.34.5, while the current hosted workflow pins Node 22.14.0. Verify the Node security patch baseline and rerun the gates on the approved deployment runtime; this settings commit does not silently change the existing CI or dependency pins.
- [ ] Rehearse the exercised settings transactions on the production PostgreSQL major version. Local PG16 fixture evidence is not PG17, the entire deployed schema or full provider/RLS certification.
- [ ] Use approved staging accounts to verify provider/MFA login, correct OpenID/operator mapping, unauthorized and revoked-session denial, permission loss and logout behavior. Never create production fixture accounts or rows to make a check pass.
- [ ] Resolve or explicitly accept the separately audited cookie/logout issuance, cookie-shadowing, handoff and source-authorization findings through the appropriate security review. This settings release does not repair them.

## Coordinated rollout and acceptance

- [ ] Deploy the backend and frontend from the same reviewed release. Purge or invalidate obsolete frontend assets and require cached clients to refresh. Older clients missing `expectedSettings` must fail safely with 400 rather than overwrite; stale baselines, settings request-ID reuse and serialization conflicts must reconcile with 409.
- [ ] Verify `/api/health`, `/api/ready` and `/api/admin/status`, then authenticated `/api/admin/session`, `/api/admin/readiness` and a bounded `/api/admin/snapshot` read. A 200 liveness response or `{ready:true}` alone is not schema, authentication or authorization readiness.
- [ ] In approved staging, have two authorized operators load baseline A. Save B once; the competing A-based write must reject and preserve its draft with no additional committed settings/audit write. Verify genuine edits survive refresh, clean forms adopt current values and Reset deliberately adopts the new baseline.
- [ ] Exercise double-click/submit bursts, refresh while saving, account/role/mode switching, unmount and responses that arrive late. Controls freeze, duplicate admission is blocked, and old operations cannot clear the new workspace or report saved.
- [ ] Verify an acknowledged save followed by an intervening operator update or failed confirmation read preserves the draft and reports reconciliation, not success. Verify network failures, HTTP 5xx and timeouts do not trigger automatic retries or new request IDs.
- [ ] Keep live feature controls and report threshold locked. Confirm no browser configuration or CSV/error/log output exposes database credentials, session fingerprints or provider tokens.
- [ ] Record acceptance outcomes, latency/error distributions, expected-conflict rates, deployment digest and rollback contact without account records or secrets. Treat simulated throughput as a test result, not a production SLO or capacity promise.

## Monitoring and rollback

- [ ] Observe 400/401/403/409 and 5xx rates separately, successful settings/audit deltas, lock waits and reconciliation reports. Investigate unexpected timeouts, false-success notices, duplicate audit commits or lost drafts; do not hide them by retrying automatically.
- [ ] If acceptance fails, pause settings writes or restrict access through the approved deployment mechanism and preserve audit/revocation history. Prefer a corrected coordinated release; rolling back to a client/server without optimistic checks reintroduces overwrite risk.
- [ ] Any rollback uses a separately approved previous immutable artifact. Do not reset settings data, delete audit rows, drop `circles_admin`, reset production passwords or rerun migrations as a routine code rollback.

## Evidence limits

Current load verification uses a disposable local database, synthetic identities and controlled transport timing. HTTP tests use a real loopback Express server but mocked authentication/mutation dependencies; DOM tests use jsdom and mock fetch. Full hosted-provider sessions, production data/grants, PostgreSQL 17, OCI/container evidence and actual deployment remain separate gates until genuinely executed. Value-based comparison deliberately cannot detect an A→B→A edit history.
