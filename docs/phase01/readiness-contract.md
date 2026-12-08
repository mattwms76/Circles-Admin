**Author:** Grok.

# Phase 0 — Readiness contracts

`GET /api/health` is process liveness only. `GET /api/ready` is an unauthenticated, no-store deployment connectivity probe: valid dedicated configuration plus bounded `SELECT 1` yields HTTP 200 and `{ "ready": true }`; missing, malformed, failed or timed-out connectivity yields HTTP 503 and `{ "ready": false }`. The probe coalesces concurrent queries and uses a short 2.5-second structural cache. No database identifier, driver message, token, account or SQL detail is returned. The injected event sink emits only fixed category/result/error-class and validated five-character SQLSTATE; the server's default sink logs failures only.

This coarse probe is not a schema/security attestation and does not grant read permissions. Authenticated schema/readiness continues to report sanitized contract information. The selected source-read contract is fail closed: live data projection requires checked source parity and fresh operator/session/application/provider and resource authority. Structural cache results may not replace actor/membership authorization. Manual, saved and direct data entry points must ultimately share that contract; Phase 2 UI wiring is explicitly deferred, so a stubbed saved-view UI reproduction can still show the old readiness presentation inconsistency.

Scoped data reads acquire the parent-circle shared lock, then recheck current authority before page/count/home on the same client. The current mobile task confirmed on 26 October 2026 that `removeMember` and `approveMember` take the parent-circle protected-mutation lock before membership access. Keep that parent-before-member ordering. The separately tracked mobile live-creation TOCTOU issue is not changed here.

The live hosting health configuration remains unchanged during source preparation. Prefer `/api/ready` for deployment readiness after a reviewed configured-environment routing check, and retain `/api/health` for liveness. No live migration, role provisioning, test account, provider or deployment is performed by the local source/tests.
