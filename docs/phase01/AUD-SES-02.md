**Author:** Grok.

# AUD-SES-02 — Application-bound session posture and revocation

## Status

Implemented at source level only. This unit restores the durable `app_id` boundary for the session-posture and revoke-other-sessions service. It does not apply a migration, contact a live database/provider, start the application service, or validate a production environment.

## Changed paths

- `server/admin/session-controls.ts`
- `server/admin/session-controls.test.ts`
- `scripts/rehearse-session-app-boundary.ts`
- `docs/phase01/AUD-SES-02.md`

## Delivered behavior

`session-controls.ts` derives `ENV.appId` only on the server and fails closed with the existing bounded 503 response when it is unavailable. It does not add an input field or public contract for application identity.

The service performs its own fresh operator/current-session lookup with `s.app_id = $4`; this preserves the existing active operator, expiry, role, transaction, and session-RLS provider-validity checks. Self posture filters both the selected current session and correlated other-session count by `app_id`. Team posture preserves the active-operator `LEFT JOIN` and applies the app filter in its `ON` clause, so provisioned operators with zero sessions in this app remain visible with count `0` and null expiry. Revoke-other-sessions filters the update by the same trusted app ID, retains the current fingerprint, and keeps the immutable audit transaction behavior unchanged.

The AES-GCM opaque cursor/session/operator binding, no-raw-session response projections, existing v1–v5 UUID cursor validation, durable provider binding behavior, and current-session preservation are unchanged.

## Public exports and parent integration

There are no new public exports and no route/API assembly changes. Existing `loadSessionPosture(pool, actor, input)` and `revokeOtherSessions(pool, actor)` signatures are unchanged.

Parent integration is required only for the new fixture drill: invoke `scripts/rehearse-session-app-boundary.ts` with `REHEARSAL_SOCKET` after the disposable fixture has installed `integration/circles-admin-security-install.sql` and before the fixture cleanup. Do not add it to a live or provider-backed path.

The local test command used an escaped empty listen-address argument (`-h \"\"`) for `pg_ctl -o`; the current `scripts/rehearse-admin.sh` literal `-h ''` loses the empty argument at `pg_ctl` forwarding time in this sandbox. Parent-owned rehearsal assembly should preserve the empty argument (or otherwise remain Unix-socket-only) when wiring the new script. No parent assembly file was changed by this unit.

## Focused credential-free checks

1. Passed:

   ```sh
   env -i PATH="$PATH" HOME="$HOME" TERM="${TERM:-dumb}" CI=1 \
     pnpm vitest run server/admin/session-controls.test.ts
   ```

   Result: 1 test file passed; 15 tests passed.

2. Passed:

   ```sh
   env -i PATH="$PATH" HOME="$HOME" TERM="${TERM:-dumb}" CI=1 \
     pnpm exec prettier --check \
       server/admin/session-controls.ts \
       server/admin/session-controls.test.ts \
       scripts/rehearse-session-app-boundary.ts
   ```

   Result: all three owned TypeScript files use Prettier code style.

3. Passed: a credential-empty, freshly initialized PostgreSQL 16 cluster using a unique `/tmp/circles-admin-rehearsal.*` Unix socket; fixture-only `circles-current-schema.sql`, `supabase-auth.sql`, and `circles-admin-security-install.sql`; then:

   ```sh
   REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-session-app-boundary.ts
   ```

   Result: 4 actual local PostgreSQL/RLS checks passed:
   - forced RLS is enabled on `circles_admin.sessions`;
   - runtime-role posture excludes foreign-app same-operator sessions, counts the own-app sibling, and lists both foreign-app-only and no-own-app-session operators with zero/null posture;
   - a foreign-app current fingerprint is denied before a revoke update, leaving sessions unrevoked;
   - own-app revoke revokes exactly the own-app sibling and retains current and both foreign-app sessions.

   The temporary cluster was stopped and removed after the command.

## Remaining limitations

- Parent still needs to wire the standalone drill into its rehearsal/verification assembly.
- Only synthetic local PostgreSQL data and the existing fixture security bundle were used. No production migration, credentials, live Supabase/provider operation, real account/device/browser validation, deployment, or publication is claimed.
- Parent retains responsibility for full-suite, full TypeScript, production build, combined bundle rehearsal, and final review/save.
