**Author:** Grok.

# `circles_app.reports` parity audit

**Scope.** Read-only inspection of the local metadata snapshot and directly related admin/mobile source only. No Supabase queries, credentials, services, dependencies, implementation edits, or production changes.

## Actual table contract

`circles_app.reports` is a mobile-owned legacy report table with:

- `id` — non-null integer identity primary key.
- `postId` — non-null integer FK to `circles_app.posts(id)`, `ON DELETE CASCADE`.
- `reporterId` — non-null integer FK to `circles_app.users(id)`, `ON DELETE CASCADE`.
- `reason` — non-null `varchar`; mobile Drizzle declares max length 500.
- `createdAt`, `updatedAt` — non-null timestamptz, default `now()`.

The snapshot records a validated unique constraint on `(postId, reporterId)`, so this is one current report row per reporter/post pair, not an immutable event stream. Mobile `reportPost` trims the reason and performs an upsert on that unique key; changing a reason updates the row and `updatedAt`. Mobile first runs `assertPostAccessForProtectedMutation`, then records a circle moderation aggregate in the same transaction. For circle posts, `recordModerationReport` derives count/reasons from all current rows for that post and upserts `circles_app.moderationCases`; global reports deliberately stay on the legacy path.

RLS is enabled but not forced. The only snapshot policy is `runtime_reports_policy` for `circles_app_runtime`, `FOR ALL`, `USING (true)`, `WITH CHECK (true)`. Therefore runtime SQL authority must remain behind named mobile/domain operations; the table policy is not an admin authorization boundary.

## Current admin parity

The console already exposes an `AdminReport` DTO and `/reports` UI. The live snapshot query joins each report to its current post/author and aggregates `count(*) over (partition by postId)`. It exposes report id, post id, subject user id/name, one reason, derived priority, created time, count, and the latest reviewer/note. `details` is always `""`; no reporter identity is exposed in the DTO. Analysts receive an empty report list. The UI can mark a report reviewing/resolved/dismissed and can separately remove the post.

However, the current resolution is only an overlay: `report.resolve` inserts into `circles_admin.report_reviews`. It does not update `circles_app.reports`, `circles_app.moderationCases`, or `circles_app.moderationActions`, and `requiresMobileEnforcement` does not classify it as mobile-enforced. Thus the console status is not the mobile moderation status and can diverge from the actual source-of-truth case. The admin query also requires the post to exist, so the `ON DELETE CASCADE` behavior makes reports disappear from the queue after post deletion. The UI's `details` field is fabricated empty, and the count is a post-wide aggregate rather than a count attached to a durable case.

## Safe fields and protected fields

**Safe, bounded read fields for a report queue/detail DTO:** report id; post id; subject user id only when required for self-review protection (not a public/account-facing field); subject display name; reason (bounded, user-submitted moderation content); created/updated timestamp; derived count/priority; current authoritative moderation status; bounded reviewer display name/note from the moderation audit. Include current post text/media only under the existing post/circle privacy policy and role scope. Prefer aggregate reasons/counts for broad queues.

**Protected or non-editable table fields:** `id`; `postId`; `reporterId`; `createdAt`; `updatedAt`; and the row's existence. Admins must not rewrite reporter identity, reassign a report, edit timestamps, or directly delete/insert report rows. Reporter identity and per-account report history are private account behavior; do not expose them in broad admin DTOs or exports. Do not expose raw account-specific follow/bookmark/activity data as a workaround.

`reason` is user-authored evidence, not an admin-editable field. It may be read by authorized moderation staff in a tightly scoped case view, but must be treated as untrusted text and bounded/redacted in exports. Do not treat `reason` as an enum: the actual mobile type is free text up to 500 characters.

## Allowed admin operations by role

- **Owner:** read a bounded moderation queue/detail; review/dismiss/resolve only through a restricted named moderation operation; remove the reported post only through the mobile moderation/domain service; view audit history. Must be blocked from self-review (own account as reporter or post author).
- **Platform admin:** same report read/review operations as owner, subject to the same self-review and privacy checks. No direct table CRUD and no broad reporter-history access.
- **Moderator:** read and resolve/dismiss cases within an explicitly authorized moderation scope. For mobile-native circle cases, the existing mobile service requires a live owner/moderator membership for the exact circle, locks the circle, rejects stale viewer scope, blocks subject self-review, and makes final decisions immutable/idempotent. A platform moderator should call an equivalent restricted adapter, not bypass those invariants.
- **Analyst:** aggregate queue metrics/read-only counts only; no reporter identity, account-level report history, raw private content, or writes. Current console behavior is safer than a broad read because it returns no report rows, but it also leaves analyst reporting gaps.

There should be no generic `report.update`, `report.delete`, bulk status, or direct SQL grant. A safe final operation is a named case decision (`keep/remove` or equivalent) against the authoritative `moderationCases` service, with immutable action history and a required bounded note. `remove` must call `deleteCirclePostForModeration` in the same mobile transaction; a report status write alone is insufficient.

## Risks and implementation notes

1. Reconcile the console with the mobile source of truth: map `circles_app.reports` to `moderationCases` by circle/source post for circle reports, and use the existing mobile `resolveModerationCase`/`moderationActions` path for final decisions. Do not make `circles_admin.report_reviews` authoritative for mobile behavior.
2. Preserve the legacy distinction: global reports do not create a circle moderation case. If the platform queue must cover them, define a separate restricted global moderation operation and authorization contract rather than pretending they are circle cases.
3. Resolve by durable case id plus parent circle scope, not an unscoped report id alone. Lock the exact parent/case at the mutation boundary, re-check live role, and use not-found/foreign equivalence to avoid existence leaks.
4. Current admin `report.resolve` permits a `reviewing` state and final `dismissed` state in the overlay, while mobile durable moderation supports open/kept/removed and one immutable final action. Define an explicit mapping; do not silently translate a dismiss into a mobile keep unless product policy approves it.
5. The current UI's “remove content then resolve report” is a two-action sequence and can diverge or partially succeed. Replace with one mobile transaction for final removal plus case action; retries must converge and conflicting final decisions must return conflict.
6. Keep current self-review protections and extend them to both reporter and post author. The mobile service already blocks author self-review; the admin overlay checks both reporter and subject, but only against the current report row.
7. Treat deletion carefully: report rows cascade when posts are deleted, while mobile `moderationCases.sourcePostId` intentionally survives a post FK clear. Queue/detail should use the durable case for historical moderation, without exposing deleted post content.
8. Existing snapshot SQL is bounded (`LIMIT 100`) but not paginated for reports. Add cursor/limit semantics before production use; avoid exporting all report rows or per-reporter history.
9. Existing admin DTO `subjectUserId`, post joins, names, reasons, and notes need role/privacy review before widening access. Keep account-specific reporter behavior out of broad dashboard/search results; expose aggregate counts and tightly scoped case evidence instead.
10. The existing `runtime_reports_policy` is `USING/WITH CHECK true`; never rely on it for platform role enforcement. Admin authorization belongs in the server/domain operation and the mobile service's transaction boundary.

## Parity conclusion

The table's exact mobile semantics are understood and the admin queue is partially present, but final admin resolution is currently an unenforced `circles_admin` overlay rather than a mutation of the actual mobile moderation source. Safe parity requires a restricted named adapter into the mobile moderation service/case tables, preserving circle ownership/moderator checks, self-review prevention, privacy minimization, immutable final actions, and transactionally coupled post removal. No broad CRUD grants are appropriate.
