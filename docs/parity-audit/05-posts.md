**Author:** Grok.

# `circles_app.posts` parity audit

**Scope.** Read-only audit of the current mobile model only: `circles_app.posts`. No Supabase queries, credentials, production changes, implementation edits, or service startup were performed. The public/private UUID-style model was intentionally excluded.

## Actual schema and semantics

`posts` has `id` (identity integer primary key), required `authorId` (FK to `circles_app.users.id`, `ON DELETE CASCADE`), nullable `circleId` (FK to `circles_app.circles.id`, `ON DELETE CASCADE`), required `text`, nullable `media` (varchar URL/string), `mediaType` enum (`text | photo | video`, default `text`), and `createdAt`/`updatedAt` timestamptz values defaulting to `now()`.

The mobile Drizzle schema matches this shape and has indexes on `createdAt`, `(circleId, createdAt)`, and `(authorId, createdAt)`. There is no source-table visibility/status column and no soft-delete marker. Related cascades are consequential: comments, reactions, bookmarks, reports, and other post references cascade when a post is deleted; moderation-case references and activity references are nullable/set-null where defined. The snapshot reports the runtime RLS policy as `FOR ALL` with `true` predicates for `circles_app_runtime`; therefore the application service layer, not a direct admin-table grant, must remain the authorization boundary.

`mediaType` is semantically coupled to content: the mobile router requires text or media, requires media for photo/video, rejects media on text posts, trims text/media, and `createPost` verifies/claims media ownership. A circle post is only created by an approved member. The post service re-checks current circle membership under a locked circle row for protected mutations.

## Current admin parity

The admin shared contract already has `AdminPost` with: `id`, `authorId`, author/avatar display, `text`, `image`, `kind`, circle/circleId, desired `status`, like/comment counts, and `createdAt`. The live snapshot query joins author/profile/circle and counts reactions/comments, suppresses private-circle text unless the actor is a platform administrator, suppresses private-circle media, and limits the snapshot to 100 rows. `Operations.tsx` already provides content search, published/removed tabs, text/photo/video filtering, review detail, aggregate counts, and remove/restore controls.

The main gap is enforcement, not a missing card: `post.status` is stored in `circles_admin.entity_state` as a desired-state overlay. `executeAdminAction` explicitly leaves source tables SELECT-only and returns `awaiting-mobile-adapter`; no mobile adapter or named operation currently changes `circles_app.posts`. Consequently, the UI can show “removed” while the mobile feed still serves the post, and “restore” has no source-table meaning. There is also no admin-specific paginated post query/detail DTO, no report/case context in the post DTO, and no safe platform moderation operation wired to the mobile service.

## Safe exact fields and protected fields

**Safe for an appropriately authorized admin read DTO:** post id; author id as an internal reference (not a public account graph); author display name and avatar where needed for moderation; circle id/name and public/private classification; text only when the actor is authorized for the relevant private circle/content review; media only as a deliberately authorized moderation preview (never expose private-circle media to analysts); media type; created/updated timestamps; bounded like/comment aggregates; current moderation-case/report summary by count/status. Analyst responses should prefer public-content metadata and aggregates and should not expose private text/media, reporter identity, bookmarks, follows, activity, or account-specific behavior.

**Protected from arbitrary admin mutation:** `id`, `authorId`, `circleId`, `createdAt`, `updatedAt`, `mediaType`, and `media`. `authorId` and circle ownership cannot be reassigned. `text`/`media` should not be silently edited by the console because mobile has no admin edit invariant or media-replacement workflow. Do not mutate likes, comments, bookmarks, reports, activity, or private account relationships through a post admin surface. A status value is not a source column and must not be presented as enforced until mobile enforcement exists.

## Allowed administrative operations

- **Owner/admin:** read bounded post moderation records, including private content only under an explicit platform-moderation authorization and audit trail; review reports/cases; request a named mobile moderation removal operation; inspect aggregate engagement. No direct SQL writes and no arbitrary field updates.
- **Moderator:** read the content needed for moderation under the same circle/privacy scope; resolve content reports through the existing moderation workflow; request removal only through a named operation that performs mobile authorization and audit. Existing mobile domain behavior authorizes a current circle owner/moderator to delete a post in that circle, but a platform moderator is not automatically a circle moderator and must not impersonate one.
- **Analyst:** read-only, bounded public post metadata and aggregates; no private text/media, no reporter/bookmark/follow/activity details, and no writes.
- **Removal (superseded 3 Dec 2026):** product policy is now a 90-day hold before permanent deletion; see `docs/mobile-schema-parity.md` and `integration/prepared-removal-hold-20261203`. Original audit text: if product policy accepts irreversible deletion, add a restricted named mobile operation (not a table grant) that records the admin decision, resolves the target/circle, invokes the mobile deletion/moderation service in one transaction, locks the circle as the mobile service does, and is idempotent. It must clear/handle the circle pin and preserve moderation audit semantics. Because deletion cascades comments/reactions/bookmarks/reports, require explicit irreversible confirmation.
- **Restoration:** not currently safe or supported. A deleted post cannot be restored from this schema without recreating content and losing cascaded relationships. Do not offer “Restore” as an enforced action. If reversible moderation is required, it needs an additive, mobile-owned tombstone/visibility design and corresponding domain service—not an admin overlay.

## Ownership, privacy, and risk protections

The mobile service’s `deletePost` permits the author or a current circle moderator; `deleteCirclePostForModeration` additionally binds the lookup to the supplied circle and requires a current circle owner/moderator, with the same transaction/authority path. `setCirclePinnedPost` locks the circle, accepts only an existing post in that same circle (or null), and the read path also checks the pinned post’s circle before returning it. Any admin adapter must preserve these invariants or introduce an explicitly reviewed platform-moderation authority path; it must not call raw `DELETE` or update `circles.pinnedPostId` independently.

Treat post text, media URLs, author linkage, private-circle membership context, and report linkage as privacy-sensitive. Do not join or export broad follows, bookmarks, activity, or account-specific behavior merely to enrich a post row. Use counts or a tightly scoped case detail. Avoid exposing private-circle content to analyst roles. Protect self-review: the current admin service blocks an administrator from reviewing their own post; retain equivalent checks for any new named operation. Log actor, target, reason, request id, decision, and enforcement result; keep idempotency and conflict handling.

## Recommended contract direction

Keep the existing read DTO as a bounded moderation projection, but rename/clarify its status as `moderationState` or `enforcementState` until it reflects source truth. Replace generic `post.status` with explicit named operations such as `post.review` and irreversible `post.remove` only after a mobile adapter/domain method exists. Remove or disable restore until the mobile model has a reversible visibility state. Keep source tables SELECT-only to the admin plane and route every mobile-affecting mutation through the mobile service tables and its existing transaction/authorization invariants.
