**Author:** Grok.

# Read-only parity audit: `circles_app.activityItems`

## Scope and conclusion

This audit covers only the current mobile activity-inbox model, not a public/private UUID model. `activityItems` is a durable, recipient-private inbox/tombstone table. It is not a general notification, audit, feed, follow, bookmark, or moderation queue. The table has forced RLS and the reviewed migration grants table access only to `circles_app_runtime`; the admin control-plane code currently has no activity DTO, query, page, or action. The safe parity position is **bounded operational aggregates and tightly scoped diagnostics only; no broad row-level browsing or CRUD**.

## Actual schema and semantics

`circles_app.activityItems` columns are:

- `id integer` identity primary key.
- `recipientId integer NOT NULL`, FK to `users(id)` with `ON DELETE CASCADE`. This is the privacy boundary: the row belongs to exactly one account.
- `actorId integer NULL`, FK to `users(id)` with `ON DELETE SET NULL`.
- `kind varchar(32) NOT NULL`, constrained to exactly `comment_on_your_post` or `membership_approved`.
- `sourceId integer NOT NULL`, positive, with no FK by design. It preserves deduplication after a source is deleted.
- `circleId integer NULL`, FK to `circles(id)` with `ON DELETE SET NULL`.
- `postId integer NULL`, FK to `posts(id)` with `ON DELETE SET NULL`.
- `createdAt timestamptz NOT NULL DEFAULT now()` and `readAt timestamptz NULL`.

The unique key `(recipientId, kind, sourceId)` makes event insertion retry-safe. The target-shape check requires approval rows to have `postId IS NULL`; current event writers also supply the required circle/post targets for live events. Deletion intentionally leaves unavailable tombstones when target FKs are set null. The source ID is opaque provenance, not safe display content.

Mobile DTOs deliberately expose only `id`, `kind`, `createdAt`, `readAt`, `available`, and conditionally current `actorName`/`circleName`; they do not expose recipient ID, actor ID, source ID, circle ID, post ID, or body text. List paging is descending-ID keyset pagination, default 20 and maximum 40. Protected procedures are `activity.list`, `unreadCount`, `preferences`, `resolveTarget`, `markRead`, `markAllRead`, `updateCategories`, and `setCircleMuted`; optional `viewerScope` is only a stale-cache affinity assertion, never identity authority.

## Existing invariant-preserving seams

`server/activity-events.ts` inserts rows only inside the source transaction after a real comment or pending-to-approved membership transition. It suppresses self-events, checks category preferences, checks circle mute state, requires current approved membership for circle comment activity, and uses `ON CONFLICT DO NOTHING`. `server/activity-service.ts` rechecks recipient ownership on every read/resolve/read mutation; checks current post/circle access at resolution; returns generic unavailable rows after deletion/revocation; makes read operations recipient-scoped and desired-state safe; and serializes preference updates with recipient/circle locks. Admin actions must not bypass these services with direct inserts or updates.

## Current admin parity gaps

- `shared/admin.ts` has no `AdminActivityItem`, activity aggregate, activity page, or activity action.
- `AdminSnapshot` and `loadAdminSnapshot` do not select `activityItems` and do not include activity metrics.
- `AdminAction`, validation, `actionTarget`, `requiresMobileEnforcement`, `canAct`, and `Operations.tsx` contain no activity contract or UI.
- `adminReadiness` does not include this private table, and the admin pool has no documented controlled access path to it.
- Existing `entity_state` writes are overlays for users/circles/posts/streams and are not an acceptable activity mutation mechanism. Activity mutations would otherwise be unenforced against the actual mobile source tables.
- No broad row-level admin search, recipient export, “mark read,” synthetic event creation, reassignment, or deletion action is safe to add.

## Safe fields and protected fields

**Safe for bounded operational output (prefer aggregates):** event kind as a fixed enum; created/read state as counts or coarse time buckets; `available`/tombstone counts; bounded delivery/deduplication/error metrics; and, for a tightly scoped owner/admin support lookup, an activity ID plus redacted status and timestamps after independently authorized account access. A UI may show totals by kind and unread/read/tombstone state without showing account behavior.

**Protected or unsafe for broad admin exposure:** `recipientId` and any recipient-identifying join; `actorId`; `sourceId`; `circleId`; `postId`; actor/profile names; circle names; post/comment content; exact per-account timelines; read timestamps when used to infer private behavior; raw rows or CSV export; and any derived joins that reveal follows, bookmarks, comments, membership approvals, private-circle access, or account relationships. Never expose source IDs as if they were public content IDs.

## Allowed admin contract by role

- **Owner:** read aggregate health and bounded counts. Optionally perform a separately audited, exact-ID support lookup returning only redacted metadata, only after an explicit account-scope authorization and with no content or relationship expansion. No direct table writes.
- **Admin:** same aggregate read. A tightly scoped support lookup may be allowed only if policy requires it and must use the same redaction, recipient authorization, rate limit, and audit requirements. No direct table writes.
- **Moderator:** no recipient-private row reads. They may see activity-related aggregate signals relevant to moderation, but moderation must operate on the underlying post/circle/user through existing named moderation/domain actions, not by changing an inbox row.
- **Analyst:** aggregate counts and coarse trends only (kind, delivery/read/tombstone totals, bounded time buckets). No account-level lookup, identifiers, names, timestamps tied to an account, or exports. No writes.

## Safe writes and risk boundaries

For this table itself, the default allowed admin write set is **none**. `markRead` and `markAllRead` are recipient actions and must remain protected mobile operations; an admin must not mark another account’s inbox read. Admin moderation should use existing source-domain services (for example post removal, circle pause, account status, or report review); those services preserve access and deletion invariants and naturally cause future resolution to become unavailable where appropriate.

If an operational requirement later proves necessary, add a narrowly named mobile/domain operation, not generic CRUD: e.g. a reviewed privacy-retention cleanup that deletes only explicitly eligible rows under a documented retention policy, preserves audit evidence without recipient content, is idempotent, transactionally bounded, and is owner-only. It must be implemented against the actual mobile table with server-side authorization, not an `entity_state` overlay. Do not add event creation, actor/recipient reassignment, kind/source retagging, read-state rewriting, or target relinking; these risk forged notifications, privacy disclosure, broken deduplication, and irreversible loss of user state.

## Recommended parity shape

Add no activity page to the current Operations UI. If operational visibility is required, add an owner/admin/analyst-safe aggregate section backed by a dedicated read-only query with explicit limits and no private joins. Keep moderator output aggregate-only. Any future support lookup should be a named, audited endpoint that reuses recipient-scoped mobile authorization and returns the mobile-safe DTO subset, never raw `activityItems`. Add readiness/health checks only as metadata inventory checks; do not grant the admin console broad table privileges or alter the forced-RLS/runtime policy.
