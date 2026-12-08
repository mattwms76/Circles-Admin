**Author:** Grok.

# Parity audit: `circles_app.comments`

**Scope.** Read-only inspection of the selected mobile model only (`circles_app.comments`), the schema snapshot, the existing admin contract/service/store/validation/Operations seams, and directly related mobile social/moderation code. No Supabase query, credentials, service, browser, implementation, or production change was used.

## Actual data contract

`circles_app.comments` has six non-null columns: `id integer` (identity primary key), `postId integer`, `authorId integer`, `text text`, `createdAt timestamptz default now()`, and `updatedAt timestamptz default now()`. It has no enum and no soft-delete/status/moderation/visibility column. `postId` references `circles_app.posts(id)` with `ON DELETE CASCADE`; `authorId` references `circles_app.users(id)` with `ON DELETE CASCADE`. The mobile Drizzle source also defines `comments_post_created_idx` on `(postId, createdAt)`. The metadata snapshot reports RLS enabled but not forced and a runtime policy granting `circles_app_runtime` `ALL` with `qual=true` and `with_check=true`; therefore database policy is not a sufficient admin authorization boundary.

The table is distinct from the unrelated UUID/public-model `public.post_comments`; this audit does not grant or infer parity with that model. There is no comments-specific enum. Text is stored as plain text; `createComment` trims the input before insert. The mobile service lists comments in ascending `(createdAt, id)` order and maps each row to `{id, author, text, createdAt}`. `author` is a viewer-aware display profile, including an `isFollowing` value when a viewer is supplied; it is not an authorization identity DTO.

## Existing mobile invariants

`listComments(userId, postId)` first calls `assertPostAccess`: global posts are readable according to the post path, while private-circle posts require a current approved circle role (`owner`, `moderator`, or `member`). `createComment` ensures the author's profile, rechecks the post and private-circle access inside a transaction with the protected parent-circle lock, inserts using the authenticated `userId` (not caller-supplied authorship), and records `comment_on_your_post` activity in the same transaction. Deleting a post cascades comments. The inspected social service exposes list/create comment operations, but no standalone comment edit/delete or admin moderation-delete operation was found. The dedicated test verifies that the viewer, not the comment author, controls the `isFollowing` profile field.

## Current admin parity

Current admin shared types contain only `AdminPost.comments: number`; the live snapshot query computes a bounded post-level count with `count(*)` over `circles_app.comments`. Operations UI displays that count but has no comment DTO, comment list/detail view, comment search, comment action, or comment-specific confirmation. `AdminAction`, validation, `actionTarget`, `requiresMobileEnforcement`, and service target checks contain no comment action. Existing post removal is a post-level desired-state overlay and is not a comment mutation.

Consequently, the current safe contract is **aggregate-only**: expose comment counts already attached to a post, subject to the existing post privacy filtering. Do not expand the broad snapshot with all comments or author account behavior.

## Safe versus protected fields

**Safe baseline fields for a tightly scoped moderation DTO:** `id`, `postId` only when the parent post is authorized and the target is bound to that post/circle, bounded plain `text` when an authorized moderation reason requires content review, and `createdAt`/`updatedAt` for chronology. An author display name/avatar may be returned only as a minimal display projection and only in the same authorized post/circle scope; do not return the mobile `Profile` object wholesale or viewer-specific follow state. Counts/aggregate comment totals are safer than row-level data for analyst and platform-wide reporting.

**Protected fields:** `authorId` as a raw account identifier; any users email/open ID, private profile/onboarding data, follow/bookmark/activity rows, or inferred social graph; unrestricted comment text export/search; timestamps as a behavioral timeline outside the authorized post; and direct database write capability. `id`, `postId`, authorship, timestamps, and text must not be caller-editable. Do not add a status field or overlay that implies mobile enforcement unless a named mobile operation actually changes the mobile source table and preserves activity/privacy invariants.

## Role-scoped admin contract (proposed, not currently implemented)

- **Owner:** bounded, audited read of a specific comment attached to an authorized moderation target; aggregate counts and privacy-safe analytics. May request a named `comment.remove` operation only after mobile enforcement exists, with self-review/conflict protections and immutable audit reason. No arbitrary field updates, impersonated create, edit, or raw account-graph access.
- **Admin:** same bounded moderation read and named removal operation, subject to platform policy and self-review protection. No direct SQL CRUD or authorship changes.
- **Moderator:** read only comments needed for an assigned/scoped moderation case or a circle they currently moderate, after rechecking current circle role and parent post visibility at the transaction boundary. May use the same named removal operation only if the mobile domain service explicitly grants that circle-moderation authority; never platform-wide enumeration.
- **Analyst:** aggregate comment counts/trends only, preferably grouped by day/post/circle with private-circle identifiers and text omitted. No row-level text, author identity, account-specific activity, or writes.

The named operation should accept the authenticated admin actor, comment ID, expected post/circle scope, and bounded reason; re-fetch and lock the exact parent, verify the comment still belongs to it and the actor is allowed, apply the mobile-owned deletion/moderation invariant, and write an audit record. A mismatched/missing/foreign target should have equivalent non-disclosing failure behavior. There must be no generic comments CRUD endpoint.

## Risks and gaps

1. No comment DTO/query/action/UI exists beyond post-level counts.
2. `circles_app.comments` has no soft-delete or moderation state, so a removal is destructive and cascades/side effects must be explicitly designed; do not emulate removal with an unenforced admin overlay.
3. The inspected mobile service has no standalone comment deletion/edit service. A future operation must be added to the mobile source (or an existing domain deletion primitive extended) before enabling admin writes; it must preserve private-post access, actor/moderator rules, activity semantics, and transaction locking.
4. The runtime RLS policy is broad `ALL true`; admin authorization must remain in the named mobile/domain service and restricted database role path, not be inferred from RLS or an admin UI.
5. Raw `authorId` and viewer-aware profile/follow details create privacy and account-behavior exposure. Prefer aggregate analyst output and tightly scoped display metadata.
6. Existing admin writes are desired-state `circles_admin` overlays and explicitly state that source tables are SELECT-only. That pattern is unsuitable for comments unless a mobile adapter performs authoritative enforcement and reports completion.
7. Content is user-authored text and can carry abuse, harassment, or sensitive personal data; any row-level console view needs bounded pagination, redaction/retention policy, audit logging, and no bulk export. There is no financial field, but deletion is irreversible and privacy-impacting.

## Recommended next seam

Keep the existing post comment count as the only current admin exposure. If moderation requires comment-level review, first define a small scoped DTO and a mobile-owned named `removeCommentForModeration` operation (or equivalent) with exact parent/scope checks, immutable audit, idempotent desired outcome, and tests for private-circle revocation, self-review, foreign post IDs, and activity/privacy behavior. Add a narrow UI only after that contract and enforcement adapter exist.
