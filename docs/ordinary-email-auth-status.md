# Ordinary email authentication: source and drill status

Status checked on 26 October 2026 at 09:40 UTC. This report concerns the mobile app’s ordinary-user authentication, not the standalone administrator’s protected Supabase/MFA enrollment.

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

The completed high-priority admin fixes are already on `mattwms76/Circles-Admin` at `42763846e354a2c04e7e068b024e2b406c1b4149`. This task will save the ready review documentation there. The app task retains ownership of its managed canonical checkout and authorized `mattwms76/Circles` mirror, and will save the auth candidate after its bounded fixes and verification settle. Until that accepted source is returned, this report does not claim that the dirty app authentication work has been committed or pushed.

No customer record, real credential or account was used by this review. No production SQL, grants, provider settings, feature-reader opt-in, service restart or publication was performed. Administrator MFA and owner-approved operator mapping remain separate and unchanged.
