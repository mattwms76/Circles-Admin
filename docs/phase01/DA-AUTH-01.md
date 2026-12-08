**Author:** Grok.

# DA-AUTH-01 — transaction-bound scoped source reads

## Owned repair paths

- `server/admin/scoped-read-authority.ts`
- `server/admin/scoped-read-authority.test.ts`
- `drizzle/migrations/0006_admin_scoped_read_authority.sql`
- `scripts/rehearse-scoped-reads.ts`
- `docs/phase01/DA-AUTH-01.md`

The prior Phase 1 unit also established scoped wiring in `parity-service.ts`, structural readiness checks, and their tests. Those parent-integrated paths are intentionally not edited by this bounded repair.

## Implemented contract

`loadDataPage` continues to require structural `sourceParityStatus.ready` before a non-protected live read. That bounded cache contains only source/catalog readiness; it never caches an actor, durable session, provider state, source user, membership, resource, or a final page result.

Exact scoped pages use `withScopedReadAuthority`. The wrapper opens exactly one `READ COMMITTED` transaction, sets bounded statement and lock timeouts, invokes the boolean-only owner helper, and supplies that same client to the live-reader/role check and final page/count/optional home work. The scoped projection has no pool reference and must not resume through `pool.query` after helper authorization. The shared parent lock remains held through the callback and `COMMIT`/`ROLLBACK`.

`0006_admin_scoped_read_authority.sql` creates `circles_admin.scoped_read_allowed(uuid,text,text,text,text,integer,text)`. It is explicitly `VOLATILE`, `SECURITY DEFINER`, schema-owner-owned, fixed-search-path, boolean-only, and executable only by `circles_admin_runtime`. It rejects NULL or invalid resource/requirement inputs. It does not add a runtime source `UPDATE` grant, change public-role privacy, or change the established source-platform-admin exceptions.

The helper first locks and validates operator/session/source-user facts `FOR SHARE`, preserving native actor-before-parent lock order. It resolves and acquires the parent circle `FOR SHARE`, then rechecks durable/app/provider/source facts and membership while that parent lock is held. The pre-parent authority result is deliberately not used for a decision.

Role semantics are exact:

- `content`: public content remains available to a valid durable actor; private content allows current `owner`, `moderator`, or ordinary approved `member`, plus the unchanged source-platform-admin exception.
- `moderator` and `stream_moderator`: ordinary membership remains exactly `owner` or `moderator`; an ordinary `member` is denied. The existing source-platform-admin exception for stream moderation is unchanged.
- No membership, an unrecognized membership role, or a NULL membership result returns `false`. A resource with no parent preserves the prior content aggregate behavior; it never satisfies a normal moderator requirement.

## Concurrency semantics

The transaction must be `READ COMMITTED` and the helper must be `VOLATILE`. A repeatable-read wrapper could capture its transaction snapshot before waiting on a parent-circle lock and then authorize an already removed member. A volatile PL/pgSQL helper under read committed obtains fresh statement snapshots for its internal queries; critically, the durable authority and membership query after `FOR SHARE` sees the committed state that existed when the parent lock became available.

The relevant native member-removal contract acquires the parent circle `FOR UPDATE` before deleting membership:

- **Parent-holder removal:** the remover holds the parent `FOR UPDATE` and has deleted the membership without committing. A reader then starts, preserves actor/session/source-user locking order, and waits for its parent `FOR SHARE`. When the remover commits, the reader's post-lock volatile authority/membership check sees no membership, returns `false`, and the wrapper returns explicit `403`. No final projection starts.
- **Reader-first:** the helper obtains parent `FOR SHARE` and authorizes before final page/count/home work. A later parent-first remover waits for that shared lock. The reader completes with the same client while the lock is retained; after the reader commits, the remover may delete and commit.

This establishes authorization freshness at the parent-lock serialization point. It does not promise a repeatable snapshot for independently issued final page/count queries; it promises the retained parent lock, current authority decision, and one transaction client through the bounded projection work.

Raw helper/database failures map to `503 Live source data is unavailable`; explicit `AdminServiceError` denials remain `403`. Native-write error translation is unchanged.

## Prepared disposable-PostgreSQL drill

After the parent-owned fixture has installed the source schema, grants, `0001`–`0003`, parent-owned `0005`, and this `0006`, invoke only against its disposable Unix socket:

```bash
REHEARSE_PHASE01=1 bash scripts/rehearse-admin.sh
```

The harness exports the app-bound rehearsal identity and calls `scripts/rehearse-scoped-reads.ts`; direct use requires the same prepared socket and `CIRCLES_ADMIN_APP_ID`:

```bash
CIRCLES_ADMIN_APP_ID=circles-admin-rehearsal \
REHEARSAL_SOCKET=/tmp/circles-admin-rehearsal.XXXXXX \
pnpm exec tsx scripts/rehearse-scoped-reads.ts
```

The drill uses randomized synthetic rows only. It verifies source readiness and lack of runtime source `UPDATE`, then separately for **posts, memberships, reports, moderation actions, and live chat**:

1. starts a parent-first remover that holds the circle `FOR UPDATE` and has deleted the reader membership without committing;
2. starts the runtime reader, obtains that runtime backend PID, and uses a bounded owner-side PostgreSQL probe to require `pg_stat_activity.wait_event_type = 'Lock'` with a blocking PID;
3. commits removal only after the lock wait is observed;
4. requires `403` and proves the page-specific final projection was never invoked.

Reader-first coverage gates the page-specific final projection with an 8-second bounded release. It starts the parent-first remover only after the gate confirms the reader has passed helper authorization, requires an observed PostgreSQL lock wait for that remover, releases the gate, and requires the authorized page to complete before removal. There is no sleep-only assertion or unbounded promise gate.

The drill additionally changes the synthetic reader to ordinary `member`, proves private post content is allowed, and proves the memberships page is denied with no projection. It restores moderator membership for the remaining readiness tests and checks missing helper, unsafe search path, and PUBLIC EXECUTE as source-readiness failures.

### Parent harness prerequisite for the lock probe

The current parent-owned `scripts/rehearse-admin.sh` creates `postgres` as a non-superuser owner and runs the drill's owner probe through that role. PostgreSQL hides other-role `pg_stat_activity` details unless the probe has stats visibility. Before claiming the actual lock-wait evidence, the parent must make the disposable owner probe able to read runtime `wait_event` fields, for example by applying a fixture-only `GRANT pg_read_all_stats TO postgres` from `fixture_superuser` or by deliberately routing just the bounded probe through the fixture superuser. This is a rehearsal-only prerequisite; it must not be added to application roles, source grants, or production SQL.

## Focused validation and pending parent evidence

Credential-stripped focused validation completed:

```bash
env -i PATH="$PATH" HOME="$HOME" CI=1 CIRCLES_ADMIN_APP_ID=current-admin-app \
  pnpm exec vitest run server/admin/scoped-read-authority.test.ts

env -i PATH="$PATH" HOME="$HOME" CI=1 \
  pnpm exec esbuild scripts/rehearse-scoped-reads.ts \
  --bundle --platform=node --packages=external --format=esm \
  --outfile=/tmp/da-auth-01-rehearse-check.mjs
rm -f /tmp/da-auth-01-rehearse-check.mjs
```

Result: **`server/admin/scoped-read-authority.test.ts` passed 8/8 tests; the scoped-read rehearsal bundled successfully; Prettier passed for all three owned TypeScript files.** The repository has no configured SQL parser for Prettier; `0006` remains manually formatted in the existing migration style.

The actual disposable PostgreSQL drill has not been run by this unit: the parent owns service start/stop and harness invocation. No live database, Supabase/provider/account access, migration application, deployment, or publication has occurred.

Parent integration still must:

1. update the parent-owned `server/admin/parity-service.test.ts` assertion at its scoped transaction expectation from `REPEATABLE READ` to `READ COMMITTED` before running the combined focused suite;
2. review/update the parent-owned private-post notice that currently says exact-circle owner/moderator authority, because ordinary member content is now allowed;
3. supply the fixture-only stats visibility above, run the Phase 1 harness, and retain the per-page parent-holder lock-wait/403/no-projection output as actual-PG evidence;
4. integrate the `0005`/`0006` bundle in order, run full checks, and retain all live/provider/account/production gates as open.

## Parent actual PostgreSQL integration result

The final 16-check drill passed against the exact prepared bundle in a fresh socket-only local PostgreSQL cluster. It observed actual lock waits before removal-first commits for all five private resource pages, verified reader-first completion for each, ordinary-member content versus moderator-directory denial, and missing/path/EXECUTE helper drift. Fixture catalog mutations use one checked-out transaction client, not mixed pool connections. No runtime raw source UPDATE grant was added.
