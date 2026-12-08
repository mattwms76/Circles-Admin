**Author:** Grok.

# Material contract re-pin review

**Result: PASS — no newly missing mandatory admin mapping, input, table, native control, SQL, RLS, or privilege change was identified for the approved operator surfaces. No material-contract blocker to the app re-pin was found.**

## Basis and limits

- Reviewed app delta: `8b0197e56c5457e8853559d2f23f689da270c540..199224560485407047832dea0d0a873cbabcd78e`; target tree is `26e8ea529beda7701ea9b8ccab84e1bf5b58f061`.
- Reviewed admin counterpart: CIR-PRIV-001 code `c068d54c937cd86ee374343abf83eac7c155957d`; documentation finalization `1b12a97daaea46886fdbf14730026f4bae31f9cd` (documentation-only after the code repair).
- This was source/diff inspection only. No tests, scripts, browser, MCP, database, edits, migrations, or commits were run.

## Newly changed shared contracts

1. **`social.membersPage.createdAtExact` — compatible.** The existing public procedure retains its `createdAt`/`id` cursor. `createdAtExact` is optional, restricted to a six-digit UTC ISO timestamp, and must resolve to the same millisecond as `createdAt`; old callers remain valid. The member-page query emits its exact PostgreSQL microsecond string only in `nextCursor` and uses a parameterized `timestamptz` cursor comparison when present. This is an ordinary consumer pagination refinement, not an admin table column, admin input, or source schema change.

2. **Private social/Home/Activity/onboarding serialization — present.** Protected social DTO paths take the circle parent `FOR SHARE`, re-read membership, and project inside the same transaction: member lists/pages, Circle Home/pin, feed DTO re-reads, comments, and Activity post targets. Activity maps an item only after a parent lock and current approved-role check; unavailable items suppress actor and circle metadata. Onboarding save/finish materialize first if needed, then derive state under the caller profile row `FOR UPDATE`, preventing a queued stale save from overwriting completion. No new app table, migration, or SQL privilege is needed.

3. **Live parent-before-lease/stream authority — present.** Consumer create/end/host heartbeat paths lock/revalidate the parent circle before host-lease and stream work. Join, viewer heartbeat, relay, leave, signal/signal-recipient, signal reads, chat, send-chat, and react likewise lock the parent before the stream and verify its unchanged circle ID. Hosts must retain the current host-capable role; viewers must pass current circle access before their active generation is accepted. This is the new ordinary consumer protection, not an admin impersonation requirement.

4. **Signed OpenID missing-source guard — present.** A signed session with a numeric actor claim fails if the currently resolved user is absent or has a different ID; it never uses provider fallback. A legacy signed session without that claim may rehydrate only when provider `openId` is non-empty and exactly equals the signed `openId`; the fallback upsert is bound to the signed identity. Missing or mismatched provider identity is rejected before upsert.

## Admin counterpart and approved boundaries

- `trpc:social.membersPage` already has the required source-projection mapping: exact-circle membership projection with bounded paging. Admin membership browsing remains its deliberately separate exact-circle, offset-based directory. Therefore no admin consumer cursor input or `createdAtExact` mapping is required.
- CIR-PRIV-001 correctly changes only the circles directory projection: unscoped row and count queries bind `allowPrivateCircle = false` and apply the same public-only predicate. A selected circle first passes `withScopedReadAuthority`/`scoped_read_allowed` in the transaction that performs the projection and count. Circle Home remains separately restricted to current source owner/moderator membership.
- The approved unscoped source-platform exception for private posts remains intact. Private circle directory metadata does **not** inherit that exception.
- The 27-table privacy-preserving policy shape and eight approved native controls remain separate projections. No newly changed app behavior requires operator impersonation, a private-circle directory expansion, message access, or lifting consumer protections.
- The checked app and CIR-PRIV-001 diffs contain no schema/migration/SQL change. The installed SQL hash/privilege posture is therefore not a required change for this re-pin.
- `stream.forceEnd` remains the inherited named source-platform-admin exception: its native routine retains the existing **lease-first, then stream-lock** order and clears only the matching lease/signals. It is intentionally distinct from the newly added ordinary consumer parent-before-lease/stream protections; no new native control, changed signature, or broadened force-end authority is warranted.

## Concurrent-work caveat

At final read-only inspection, the app worktree had an untracked `node_modules/`, and the admin worktree had concurrent uncommitted `server/admin/app-parity.test.ts` and `shared/app-capabilities.generated.json` changes, consistent with the stated parent-owned manifest/test activity. They were not altered or evaluated as accepted source. The reviewed accepted app tree and the CIR-PRIV-001 service/SQL boundaries above remain the basis of this conclusion.

## Parent verification resolution

The temporary owned dependency symlink was removed after19focused app tests, and `git status --porcelain` on the accepted detached app is empty. The regenerated66-module/84-capability/15-SQL inventory passed `--verify` on that clean source. Parent-owned manifest/test changes passed340admin tests/types/build; their save is recorded in the final re-pin receipt, not presumed by this read-only review.
