**Author:** Grok.

# High-priority audit remediation — 26 October 2026

The original audit and targeted reproductions reviewed clean source `9bb9ae17ae09418ff8f921c75752824be8deb488`. They demonstrated the application-token renewal flaw through the actual Express route with mocked durable state, and the executor membership flaw against the exact generated SQL bundle in a private PostgreSQL cluster. No real account, provider token, production record or live database mutation was part of that evidence.

## Session restoration cannot renew authority

The old route accepted a still-valid signed token after durable logout, minted a new session and omitted the former provider binding. The fixed bootstrap delegates to the normal durable-session authenticator and returns the original token only. It cannot insert a session, extend expiry or turn a Supabase-bound session into operator authority. Restore requires exact Origin plus the custom administrator header; rejected restores emit no cookie and cannot clear a separate valid cookie. Successful cookies are capped by the validated durable expiry.

Six focused real-SDK/HTTP regressions pass using synthetic JWTs and mocked database calls. They cover revoked, missing and expired durable state; header/origin rejection; active operator restoration with the same token; and provider-bound restoration without new binding/session issuance. A genuine platform identity assertion has no independently verified distinct verifier contract here, so it cannot create authority through bootstrap. Fresh sign-in continues through the existing OAuth callback or Supabase MFA exchange.

## Sealed executor installation

The original dirty-role fixture showed that a stale non-runtime SET member survived the exact installation bundle, assumed the executor, changed a source membership role directly and produced no native audit. This requires raw database access and pre-existing role drift; fresh live metadata showed no installed administrator executor or control plane.

The remediation adds strict role/membership/function posture checks to prepared installation and readiness, with an additive upgrade check. Only the explicitly trusted schema-owner administrative edge may remain where required, without SET or INHERIT. Unsafe retained catalog state must abort the single production bundle rather than silently repair unrelated roles or partially commit. The exact atomic bundle passes the clean native-operation drill and rejects the historical dirty SET-member fixture with three rollback checks. Four clean-install assertions and four post-install drift checks pass, covering stale membership, CREATEROLE, named EXECUTE grants and executor-owned callables in any schema. The integration review caught a PostgreSQL 16 creator-grant cleanup defect and a foreign-schema inventory gap; both were corrected and their affected paths were retested. No SQL is automatically applied by the application.

## Patched and non-inflating request parsing

The compatible dependency override locks `express > body-parser` to patched **1.20.9**, addressing CVE-2026-111181. Both request-body parsers additionally reject compressed input with `inflate: false`, preserving the one-megabyte limit and ordinary JSON/forms. Sanitized parser errors return bounded JSON responses, not body excerpts or stacks.

Six disposable local HTTP tests pass: ordinary JSON, nested URL-encoded forms, rejected compressed JSON/forms with advisory-shaped trailing bytes, oversized-body rejection and malformed-JSON sanitization. The fixture remains responsive after rejection. No hostile request was sent to the resident Preview or production service.

## Formatting and release boundary

All 18 files listed by the audit were formatted. The equivalent audited Prettier scope passes, and the generated 27-table schema contract still passes its four tests. The full suite now passes **149 tests in 20 files**, TypeScript and the production build pass, and the equivalent audited formatting scope is clean. The exact-bundle rehearsal passes all 12 control-plane, 14 native, 11 Auth/RLS and three optional-reader checks, plus the separate dirty/clean/drift sealing drill. All use disposable synthetic data, not production. Other medium/low audit findings and unrelated dependency advisories are not claimed resolved by these three fixes.

Production installation, account provisioning, credentials, real-provider/browser verification, optional feature-reader activation and publication remain unapproved. The installer bundle has changed; an older approval or hash cannot authorize the new payload. Production activation documentation now requires the regenerated, reviewed single outer transaction.
