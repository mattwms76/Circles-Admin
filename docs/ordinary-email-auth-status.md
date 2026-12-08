**Author:** Grok.

# Ordinary email authentication: source and drill status

Status checked on 26 October 2026 at 09:40 UTC. This report concerns the mobile app’s ordinary-user authentication, not the standalone administrator’s protected Supabase/MFA enrollment.

**Later catalog note (27 October 2026):** `circles_identity.provider_links` is present in the live database. It maps a provider subject to a numeric app user for ordinary email sign-in. It does not link admin operators to consumer email, and the console does not query it. The notes below describe the 26 October source state.

**Latest accepted-source status (12:17 UTC):** the app email-auth code is now accepted and pushed to GitHub at `3d0602e056a9443bcba39c54d45a5e465fc51687`. See the final source-and-push confirmation section. Earlier WIP entries below are retained as history; exact-source CI remains pending and runtime/production activation did not occur.

## Exact accepted source versus dirty candidate

The app task reports accepted managed source `b2b68be6f3e374555b7e9ec6a332a1af5761c94b`. Independently fetched GitHub main remains `f468e3049ba33ef48913b318e7a21a7f72098838`, with tree `74cec3a882098660b45a65f2e24cdb2e54325a69`. This is the five-UI-batch baseline, not email-authentication implementation. No email-auth files or migration `0014_circles_email_identity.sql` are present in that fetched revision.

The app task’s dirty candidate adds `server/_core/email-auth.ts`, `server/_core/email-identity.ts`, `operations/migrations/0014_circles_email_identity.sql`, `components/email-auth-form.tsx`, `lib/email-auth-client.ts`, `lib/email-auth-ui.ts`, `app/account/email.tsx`, and focused auth/identity tests. Parent integration, environment, profile/hooks and backup documentation are also work in progress. Its latest message explicitly says the candidate is **not ready or accepted**. These candidate files are not present in this task’s detached source copy and have not been independently inspected here.

At 09:40:48, the app task reported six integration seams being repaired: source-allocation races; Express CORS/parser JSON error behavior; migration policy versus backup preflight mismatch; native enum/trigger and dump-TOC restore dependencies; native cancellation/drain caller wiring; and captured bearer cleanup after failed confirmation. Saving authorization does not authorize publishing an unverified success claim, overwriting those concurrent fixes, production installation or runtime activation.

## Drill evidence and its limits

At 09:44:29, the app task supplied an exact WIP migration hash and raw PostgreSQL evidence. Migration `operations/migrations/0014_circles_email_identity.sql` has reported SHA256 `3aa2fc177771c1851070f227606520f8c4ce4bb63641cd690b978a1b7d7e2e50`. The reported parent raw-PG17 command is:

```sh
env -i HOME=/home/ubuntu \
  PATH=/home/ubuntu/.cache/circles-node-runtime/node-v22.23.4-linux-x64/bin:/usr/bin:/bin \
  LANG=C.UTF-8 CI=1 CIRCLES_EMAIL_AUTH_LOCAL_PG17=1 \
  POSTGRES17_BIN=/usr/lib/postgresql/17/bin \
  node tests/email-identity.pg-test.mjs
```

It exited **0** and printed passing inventory, RLS, privileges, source-row locking, uniqueness and rebinding/ABA checks. The script has no executed assertion counter; none is invented here. This is app-task execution evidence, not an independent rerun from the accepted GitHub baseline. The task also reports 17 mocked-provider backend tests and 42 parent readiness/template/backend tests passing. These do **not** establish actual identity-store HTTP/application-session/logout proof, which is still running while allocation-race and native enum/trigger backup repairs settle. The earlier 602-test baseline/UI results are not email-authentication proof.

Requested follow-up proof covers verified versus unverified provider identity; repeated UUID login mapping to the same numeric source user; explicit connection requiring both the current Circles actor and verified provider identity; no email-only linking or role promotion; colliding mappings and allocation races with transaction rollback; registration-policy rollback; and application-session logout/revocation. Real password validation, confirmation-email delivery, provider-account creation and native interaction remain separate unverified boundaries.

## Current Supabase metadata, not candidate-local installation

Read-only catalog queries show all **27 `circles_app` source tables have RLS enabled**, with five forcing RLS. `anon` and `authenticated` have zero source table grants, no source/auth schema USAGE or CREATE, and cannot assume `circles_app_runtime`. The runtime is NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE and NOINHERIT; it has schema USAGE, not CREATE, and cannot assume or inherit the database owner.

The source RLS policies target the trusted server role and generally use `USING (true)` / `WITH CHECK (true)`; the migration marker has a read-only policy. Therefore ordinary-user resource isolation is enforced by validated API actor/resource checks, **not per-provider-JWT direct database row policies**. The private existing OAuth state table has enabled/forced RLS and server-role access. The [exact API authorization review](mobile-api-authorization-review.md) traces application JWT/durable session/database user into ctx.user and current resource checks. It identifies a source-level live circle-membership revocation race; no runtime race proof or fix is claimed. This is not a substitute for the unfinished email identity drill.

Fresh catalog checks at 09:40:26 show **`circles_identity`, `provider_links`, and `circles_admin` absent**. This is live metadata only, not proof of the candidate-local migration. The exact WIP DDL details reported by the app task are:

| Structure or privilege      | Candidate contract                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Table/owner                 | `circles_identity.provider_links`, owner `postgres`                                                           |
| Provider identity           | `provider_subject UUID PRIMARY KEY`                                                                           |
| Source identity             | `user_id integer NOT NULL UNIQUE REFERENCES circles_app.users(id) ON DELETE CASCADE`                          |
| Timestamp                   | `created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()`                                        |
| RLS                         | ENABLE plus FORCE; exactly two runtime-targeted SELECT `USING (true)` and INSERT `WITH CHECK (true)` policies |
| Server runtime              | Schema USAGE and table SELECT/INSERT only                                                                     |
| Denied runtime capabilities | CREATE, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER                                                         |
| Denied external roles       | PUBLIC, anon, authenticated and service_role schema/table access                                              |
| Administrator boundary      | No new role, function or operator privilege                                                                   |

The UUID primary key and unique source user prevent one subject from rebinding to another user or multiple subjects from attaching to one numeric source user through runtime updates. The foreign key removes links when the source user is deleted; immutable runtime mapping and actor/proof checks must still be tested through actual store/session methods, not inferred solely from DDL. The broad trusted-runtime policies are not per-user `auth.uid()` filtering. Explicit connection must require current Circles actor plus provider-verified identity, and must never use email-only matching or promote roles. These details were supplied as a WIP structural summary; the actual migration is not in the accepted fetched revision and is not installed live.

## Saving and activation boundary

The completed high-priority admin fixes are already on `mattwms76/Circles-Admin` at `42763846e354a2c04e7e068b024e2b406c1b4149`, and the initial ready review documentation was saved at `fe5365f5d6edb56ff31cbb0730f4f9739b1af281`. The app task retains ownership of its managed canonical checkout and authorized `mattwms76/Circles` mirror, and will save the auth candidate after its bounded fixes and verification settle. Until that accepted source is returned, this report does not claim that the dirty app authentication work has been committed or pushed.

No customer record, real credential or account was used by this review. No production SQL, grants, provider settings, feature-reader opt-in, service restart or publication was performed. Administrator MFA and owner-approved operator mapping remain separate and unchanged.

## Intermediate coordination update — 12:12 UTC

The app task still reports the source-only email candidate **unsaved**, with final integration checks running. No accepted email-auth canonical commit or GitHub mirror bundle has been returned. The saved review/status snapshot is on the separate admin repository at `fe5365f5d6edb56ff31cbb0730f4f9739b1af281`; this does not contain the dirty app candidate.

Reported allocation repair now uses the actual `EmailIdentityStore`, Drizzle and `RuntimeRolePool`, sharing the existing registration-gated user upsert in the **same transaction**. Normalized-email locks serialize legacy/provider allocations and concurrent UUID conflicts. New email-issued app sessions optionally carry a signed numeric actor binding, retained through durable JWT verification and checked before missing/recreated-user fallback. The task reports synthetic SDK unit coverage for that binding. These are reported code/check outcomes, not source independently inspected from a newly accepted revision here.

Reported checks are: session integration **26 tests across 6 files**; ingress/readiness/backend/environment **35 tests across 5 files**; strict TypeScript and workflow lint; private backup **109 Python tests**; and a real-source PG17 backup drill with **3 cases** covering baseline-without-identity and mapping-present branches. The backup work validates eight exact native enums, one message-trigger function/signature/hash and its trigger. Malformed or extra identity structures fail closed; the 28-table baseline does not bootstrap identity, while the optional identity branch has 29 tables. The task reports all of its prior disposable fixtures cleaned up.

The PG17 backup drill is **not** the pending full ordinary-auth HTTP/session drill. Real HTTP with a mocked provider plus actual PostgreSQL mapping/durable-session checks and full integration checks are still running. Real provider password validation, confirmation email, accounts/devices, Google, admin/MFA/operator mapping, production SQL and feature-reader activation remain unverified or unapproved as applicable. The separate source-level live-membership race finding has not been claimed fixed by this update.

## Completed local HTTP/PG17 drill — 12:14 UTC

The app task reports that the settled authentication drill was independently rerun by its parent and completed **12 executed cases, all passing**, against baseline plus migrations `0001` through `0014` in disposable PostgreSQL 17. Actual components include `registerEmailAuthRoutes`, `RuntimeRolePool`, merged-schema Drizzle, `EmailIdentityStore`, `DrizzleApplicationSessionStore` and `SDKServer` HMAC signing plus durable verification/revocation.

The provider is a **strict in-process mock**; there is no real provider password, email-delivery or account proof. HTTP actor lookup deliberately uses a fixture adapter that calls real `SDK.verifySession`, reads the current PostgreSQL actor and checks a matching positive numeric claim. This is **not production `SDK.authenticateRequest` HTTP coverage**; the actual SDK actor guard is reported separately unit-tested. No broader native, production or real-provider inference is made.

Reported case coverage includes invalid/unconfirmed identity with no allocation; new/repeated provider UUID retaining the same numeric user while issuing distinct session JTIs and default roles; generic confirmation signup; legacy-email collision without auto-link; explicit native connect requiring both proofs and ignoring caller identity; immutable conflicts/roles; actor mismatch; exact-token durable revocation preserving a sibling session; forced RLS, runtime SELECT/INSERT-only privileges, and anon/authenticated denial of the private map. All fixture cleanup is reported true, with no real accounts or production credentials.

The remote app-task evidence is `http-pg-result.md` and `final-auth-drills/results.json` under its private `circles-email-auth-20261026` workspace; those are not local attachments or independently inspected files in this admin task. Raw identity, role and source-allocation drills are also reported passing. Full TypeScript/unit/build/audit/environment checks and three existing feature PG suites are reported passing, but one lint gate is being repaired and final review, accepted canonical/mirror source and exact-source CI are still pending.

The app task acknowledged the separate live-membership TOCTOU finding as existing review-only scope outside its auth candidate, with no live change. This local drill does not authorize SQL installation, provider changes, administrator activation, feature-reader opt-in or publication.

## Accepted source and push confirmation — 12:17 UTC

The app task reports accepted source-only managed main `0272aa3b170094fd94b531560557fed2cddd261f` and GitHub `mattwms76/Circles` main `3d0602e056a9443bcba39c54d45a5e465fc51687`, with identical tree `759e3c9360f897d42c707b5531a81fb2e335b666` and both working trees clean. This admin task independently fetched and verified that GitHub commit/tree and confirmed the email modules, tests, drills and prepared migration are present. This supersedes the earlier unsaved-candidate status without erasing its evidence history.

The app task reports **654 tests across 130 files**, strict unused TypeScript, zero-warning lint, formatting, environment/auditor checks and API build passing. Home 11, Activity 12 and Moderation 7 PG17 cases and the raw-role/source-allocation/12-case HTTP-session identity drills pass with cleanup. Final read-only six-seam integration review is reported passing. Provider and HTTP actor-adapter limits remain exactly as documented above; this is not a real-password/account/device claim.

Prepared migration `0014` retains SHA256 `3aa2fc177771c1851070f227606520f8c4ce4bb63641cd690b978a1b7d7e2e50`. The app task also reports its private backup main `17251ccca208645e94c8fbd905bfc0802e442c68` clean and pushed, with 109 Python tests and three source-shaped PG cases. This task has not independently accessed the private backup remote or its files.

Automatic CI/container results for the exact accepted app source remain **pending**, not claimed passed. The app task reports the running API still serves its preceding five-batch source and email status is 404: source saving did not install SQL, enable email runtime, restart services or publish. Google, administrator enrollment/MFA, feature-reader activation, real accounts and production changes remain untouched. The separate live-membership race is acknowledged and tracked, not fixed by the email release.

Independent diff inspection of the accepted app GitHub source confirms no changes to `server/_core/context.ts`, `server/social-permissions.ts` or `server/live-router.ts` relative to the reviewed five-batch baseline. `server/_core/sdk.ts` does change (31 added/3 removed lines), consistent with the reported signed numeric actor binding. The earlier authorization report remains explicitly pinned to its prior source; this confirmation is not a new exhaustive audit of the updated SDK.
