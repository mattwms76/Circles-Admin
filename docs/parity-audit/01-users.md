**Author:** Grok.

# `circles_app.users` parity audit

**Scope.** Read-only audit of the selected current mobile model only. No Supabase query, credential access, production change, implementation edit, Git operation, service start, dependency install, or browser use was performed. Evidence was limited to `docs/supabase-schema-snapshot.json`, the existing admin console seams, and directly related mobile schema/auth code.

## Authoritative table semantics

`circles_app.users` is RLS-enabled (not forced) and has the runtime `ALL` policy `runtime_users_policy` for `circles_app_runtime` with `qual=true` and `with_check=true`. The table has:

- `id integer` identity primary key.
- `openId varchar` non-null, unique (`users_openId_key`), and the mobile OAuth identity key.
- `name text` nullable.
- `email varchar` nullable.
- `loginMethod varchar` nullable.
- `role circles_app.user_role` non-null, default `user`; the mobile enum is exactly `user | admin`.
- `createdAt`, `updatedAt`, and `lastSignedIn` non-null `timestamptz`; the latter defaults to `now()` and is refreshed by OAuth sign-in/upsert.

There is no `status`, `suspended`, `verified`, `handle`, `avatar`, or `bio` column in this table. Public profile fields belong to `circles_app.profiles`; profile identity is linked through `profiles.userId`. Circle membership roles are a separate `memberships.role` enum and must not be confused with `users.role`.

The mobile source confirms `users` is in the private `circles_app` schema and Drizzle defines the same nine columns. `server/db.ts::upsertUser` preserves the unique `openId` conflict target, refreshes `lastSignedIn`/`updatedAt`, and may set the platform `role`; OAuth and SDK login paths call this domain upsert. Any account mutation must preserve this identity/session flow rather than replacing it with a console-side row update.

## Current admin contract and gaps

The admin snapshot currently selects `users.id`, `name`, `email` (only for owner/admin), `role`, `createdAt`, and `lastSignedIn`, joins `profiles` for `name/handle/avatar/bio`, and computes post and membership counts. It maps `status` and `verified` from `circles_admin.entity_state`, not from mobile data. `AdminUser` therefore mixes authoritative profile/account fields with two desired-state overlay fields.

The shared action contract exposes `user.status(active|suspended)` and `user.verify(boolean)`. Validation bounds IDs and requires an audit reason. `executeAdminAction` never updates `circles_app.users`; it writes `circles_admin.entity_state` and an audit record, returning `awaiting-mobile-adapter` when enforcement is enabled. The UI offers suspend/reinstate, verification toggle, email search/display, and counts. Demo mode mutates only browser state and explicitly says it never affects mobile.

This is a material parity gap: the UI can present an apparently changed account while the mobile app has no native field or enforcement path. `status` and `verified` must remain unavailable as authoritative user fields until restricted named mobile operations are implemented in the mobile source and consumed by auth/content/session gates. Do not add a generic admin CRUD grant or an unenforced overlay as the fix.

The current list also counts all posts and memberships without a user-facing privacy scope. Counts can be retained only as bounded aggregates; do not add follows, bookmarks, activity feed items, direct messages, push devices, notification preferences, or other account-specific behavior to a broad user DTO. If operational support needs any of these, expose a separately authorized, tightly scoped aggregate or case-specific detail route.

## Safe exact fields

For a bounded admin read DTO, the exact mobile fields are:

- `id` as an internal target identifier, never caller-controlled identity authority.
- `name` (nullable, normalized for display).
- `createdAt` and `lastSignedIn` (timestamps; last sign-in is sensitive operational metadata).
- `role` as the exact mobile enum `user | admin`.
- `email` and `loginMethod` only under an explicit owner/admin sensitive-read policy; redact from moderator/analyst views. Email is nullable and must not be used as the mutation key.
- `openId` only for tightly controlled identity correlation (owner/admin service boundary); never render it in the general user list, export it, or accept it from the browser as authority.

Profile `handle`, `avatar`, `bio`, and profile display name may be joined as public-profile presentation fields, with the profile's own authorization and privacy rules. Post and circle totals may be returned as bounded aggregates, but they are not fields of `users` and must not imply access to the underlying private activity.

## Protected fields and risks

- `id`, `openId`, unique identity binding, `role`, `createdAt`, `updatedAt`, and `lastSignedIn` are protected from console writes. In particular, never let an operator rebind `openId`, promote `role`, rewrite timestamps, or forge sign-in activity.
- `email`, `loginMethod`, and OAuth/account identity are privacy-sensitive and must not be exposed to analysts/moderators by default or used for bulk export/search without a documented need.
- `status` and `verified` are not real mobile fields today. They are protected desired-state concepts, not safe direct columns. A future implementation must define exact mobile semantics, session/token behavior, login rejection, content visibility, idempotence, recovery, and audit before enabling them.
- Never delete users through admin CRUD. Cascades affect profiles, posts, memberships, follows, bookmarks, conversations, reports, and other account-linked data; circle ownership also has restrictive relationships. Deletion is irreversible/privacy-destructive and outside this contract.
- Do not expose private circles, direct-message contents, activity items, follows, bookmarks, diagnostics, wallet/ledger data, device tokens, or notification preferences through this table's broad list. These can reveal relationships, private behavior, financial state, or security material.

## Allowed admin operations

- **Owner:** bounded read of the user DTO; sensitive identity fields only when needed; inspect exact platform role and safe aggregates; review audit history; request named account-state or verification operations only after mobile enforcement is proven. Owner must not self-suspend/rebind/delete/promote through this surface.
- **Platform admin:** same bounded read and sensitive-read policy as owner; may request user status and verification operations for non-self, non-platform-admin/operator targets once the mobile adapter/domain operation is active. Existing `requireTarget` correctly blocks self changes and account suspension of platform-admin/operator accounts; retain equivalent server-side checks, not UI-only checks.
- **Moderator:** read-only, privacy-minimized user context needed for moderation (display identity and case-relevant aggregates); no email/openId by default; no user status, verification, role, identity, or deletion writes. Moderation actions belong to moderation/content operations, not user CRUD.
- **Analyst:** aggregate/read-only operational metrics and redacted user DTO; no email/openId or broad private-account behavior; no writes.

Existing role mapping (`owner` broad, `admin` for `user.*`, moderator content/report actions, analyst read-only) is a reasonable control-plane baseline, but it must not be interpreted as authorization to update the mobile `users` table directly.

## Required implementation direction (future work, not performed)

1. Keep the console query read-only against `circles_app.users` and use a narrow DTO with explicit redaction by operator role. Prefer keyset/bounded pagination over an unbounded export.
2. Replace the conceptual overlay-only path with restricted named operations in the mobile source, executed by a trusted adapter and transactionally checked against current target identity/role. The operation must update the actual mobile source/state used by login and authorization, preserve OAuth upsert invariants, and define session revocation or access behavior.
3. Keep independent desired states as independent operations; do not offer arbitrary column patching. Require a fresh actor/target authorization check at the serialized mutation boundary, prevent self-targeting, protect `users.role=admin` and active platform operators, and write immutable audit records with bounded reasons and idempotency keys.
4. Add isolated tests for exact DTO redaction, target protections, enum handling, stale/revoked sessions, concurrent sign-in versus account-state changes, and no exposure of follows/bookmarks/activity/direct-message data. Do not claim native/mobile enforcement until the actual mobile source service and tests demonstrate it.

## Conclusion

The users seam is currently **readable with a bounded/redacted DTO**, but only **desired-state administrative actions** exist. Safe parity is read-only inspection plus audit/control-plane intent. Broad CRUD, direct `circles_app.users` updates, user deletion, role promotion, identity rebinding, and broad private-account inspection are not safe or supported. The highest-priority gap is an authoritative named mobile account-state/verification contract; until then the UI must not imply that suspension or verification affects the mobile app.
