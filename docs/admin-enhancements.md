**Author:** Grok.

# Six admin operator enhancements

This source update adds the six enhancements approved on 26 October 2026 to the standalone Circles Admin repository. It does not introduce a mobile global-admin console, activate feature settings, grant new source moderation authority or apply any Supabase migration.

## Product behavior

| Enhancement            | Intended behavior                                                                           | Privacy and authority                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Filtered audit exports | UTC review interval, exact action filters, stable cursor and explicit cap; formula-safe CSV | Owner/admin only; audit every successful export. Moderator summary access stays redacted.                  |
| Saved scoped views     | Bounded browser-local saved table/query/scope/limit, rename/delete/load                     | Mode/operator/role isolated preferences only, not rows/notes; live API rechecks current permission.        |
| Schema-drift dashboard | Sanitized typed issues grouped by table/capability with blockers and guidance               | Captured metadata is not live readiness. No SQL bodies, tokens or raw unknown errors.                      |
| Session controls       | Revoke other own sessions while retaining current; privileged count/expiry posture          | No per-user session browser, fingerprints, provider subjects or IP disclosure.                             |
| Review handoffs        | Exact-circle advisory case claim/release and bounded worksets                               | Provisioned, currently source-authorized operators only. Assignments never grant final-decision authority. |
| Accessibility          | Chart data tables, keyboard search, skip focus, mobile modal focus and DOM coverage         | Tests use stubbed providers and synthetic data only.                                                       |

## Installation and verification boundaries

The existing admin security bundle has not been approved or installed in production. The new handoff storage migration is additive and separately reviewed; a missing table must fail closed rather than pretend an in-memory queue is live. Saved views are explicitly browser-local and do not require a server-storage migration.

The unrelated P1 audit findings remain tracked by the audit: first-owner INSERT protection, retained runtime-role sealing, legacy live overlays and capped overview truth. This enhancement request does not imply those findings are resolved or authorize activation of the current SQL bundle. Resolve them and obtain approval for an exact reviewed payload before deployment.

Source verification will use the full unit/HTTP/DOM suite, TypeScript, production build and disposable PostgreSQL with no production DSNs/accounts. The final verification report will distinguish service/fixture/auth seams and real-provider/native/live gaps. Implementation and verification passed. See [the final verification report](enhancements/verification.md).
