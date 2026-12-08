**Author:** Grok.

# `circles_app.moderationCases` parity audit

**Scope.** Read-only audit of the selected current mobile model only. No Supabase query, credentials, implementation edit, migration, service start, browser use, or production change was performed. Evidence is the local schema snapshot captured 2026-10-24, the Circles mobile source, and the existing admin console source.

## Contract and actual semantics

`circles_app.moderationCases` is a forced-RLS table. Its columns are:

- `id` integer identity primary key.
- `circleId` integer, required, FK to `circles.id` with `ON DELETE CASCADE`.
- `postId` integer nullable, FK to `posts.id` with `ON DELETE SET NULL`; this is the still-current post target and can disappear after removal.
- `sourcePostId` integer required and positive; stable report aggregate key retained after `postId` is cleared, so a later report cannot merge into the wrong case.
- `subjectUserId` integer nullable, FK to `users.id` with `ON DELETE SET NULL`; the reported post author, not a reporter identity.
- `status` varchar(16), default `open`, constrained to `open | kept | removed`.
- `reportCount` required positive integer: aggregate count of one-row-per-reporter legacy reports for the circle/post.
- `reasons` required JSON array, max 20 elements; mobile semantics are `{ reason: string, count: number }[]`, ranked by count then reason. It intentionally contains no reporter IDs and no post body/media snapshot.
- `createdAt`, `lastReportedAt` required timestamptz; `resolvedAt` nullable timestamptz and set only on final resolution.

The unique constraint `(circleId, sourcePostId)` makes the table an aggregate, not an event log. Other validated constraints include positive `sourcePostId`, positive `reportCount`, status enum, and reasons-array shape. `moderationActions` is directly related: one immutable final action per case through unique `caseId`, decision `keep | remove`, bounded note, nullable reviewer FK, and cascade on case deletion. Both tables have forced RLS; the snapshot shows a runtime policy with `USING/WITH CHECK (true)`, so the effective boundary is the restricted runtime service plus domain authorization, not row policy filtering.

The mobile implementation confirms that report ingestion is performed inside the existing serialized social transaction (`server/moderation-events.ts`). It upserts by `(circleId, sourcePostId)`, refreshes `postId`, `subjectUserId`, `reportCount`, `reasons`, and `lastReportedAt`, and deliberately never changes `status` or `resolvedAt`; final decisions never reopen and later reports cannot rewrite decision/note/history. `server/moderation-service.ts` provides the authoritative list/detail/resolve operations. Every operation checks the exact circle, locks the circle, verifies live membership as current circle `owner` or `moderator`, rejects stale `viewerScope`, and scopes case lookup by both `circleId` and `caseId`. Detail returns a bounded current post and action history without reporter identity. Resolution is transactional, blocks self-review, accepts only `keep | remove`, trims the note and limits it to 500 Unicode code points, reuses the authorized social post-removal helper for `remove`, and rejects a different decision/note after finalization.

## Current admin parity and gaps

The admin contract in `circladmin/shared/admin.ts` has no `AdminModerationCase`, no case collection in `AdminSnapshot`, no `moderationCase.*` entity/action, and no page or route. `AdminReport`/`report.resolve` model the separate `circles_app.reports` plus `circles_admin.report_reviews` platform queue (`open | reviewing | resolved | dismissed`), not the mobile case status/decision model. `server/admin/service.ts` reads only the legacy reports queue and writes only `circles_admin.report_reviews`; it never reads `moderationCases` or `moderationActions`. `validation.ts`, `actionTarget`, `requiresMobileEnforcement`, and the role matrix have no case operations. `Operations.tsx` renders only the platform Reports page, and its “Remove and resolve” path performs a platform post state action plus a platform report review; it does not create a mobile `moderationActions` record or call `resolveModerationCase`. The demo data likewise has only synthetic platform reports.

This is a real missing DTO/query/UI seam, but it must not be filled by adding generic CRUD. The README correctly states that existing circle-level moderation history is separate from the platform report-review layer and that the admin console must not rewrite previous circle-moderator decisions.

## Safe fields and protected fields

**Safe for a bounded admin aggregate DTO (subject to role and privacy policy):** case ID; circle ID and a non-sensitive circle display label; `postId` only as an existence/current-target indicator; `sourcePostId` only as an opaque operational correlation ID; status; positive report count; normalized reason labels/counts with a bounded maximum; created/last-reported/resolved timestamps; and a bounded, redacted action summary (`keep | remove`, action time, and reviewer display name only where authorized). A detail view may include the current circle post through the existing post authorization path, never by trusting a client-supplied circle or account ID.

**Protected or non-writable fields:** `circleId` (cross-circle access/ownership boundary); `sourcePostId` (stable aggregation identity); `postId` and `subjectUserId` (foreign-key-linked target identity); `status`, `resolvedAt`, `reportCount`, `reasons`, `createdAt`, and `lastReportedAt` (domain-maintained lifecycle/aggregate fields); all primary keys and FKs; action reviewer identity and immutable action history; reporter identities, report rows, private account activity, bookmarks, follows, direct messages, private media, and any broad account-behavior expansion. Do not expose raw private profiles or infer a reporter from counts/reasons. Do not allow editing reasons/counts/timestamps, moving a case between circles, changing its source post, deleting a case, or clearing history. Case deletion is especially destructive because `moderationActions` cascades.

## Recommended allowed operations (named operations only)

- **Platform owner:** bounded cross-circle aggregate read and authorized detail read; audit/export only of the bounded DTO. No direct table insert/update/delete. A future final-decision operation is allowed only if product explicitly grants platform owner cross-circle moderation authority and the mobile domain service is extended with a named platform-authorized operation that preserves circle lock, self-review, current-target, idempotency, and immutable-action invariants.
- **Platform admin:** same bounded read as owner only where operational need is approved; no direct case mutation. Do not equate platform admin with mobile circle owner/moderator membership. No resolving/removing through the current mobile API without a separate, explicit delegated-authority contract.
- **Platform moderator:** read-only bounded aggregate queue (status/count/reasons/timestamps and current public/community target only when allowed); no access to reporter-level or private account activity. No direct mutation. A write could be added only through the same explicitly delegated named mobile operation, not by granting table UPDATE/DELETE.
- **Analyst:** aggregate-only, privacy-minimized read (counts, statuses, reason aggregates, and dates; preferably no subject identity, raw post body/media, reviewer private identity, or per-account browsing). No detail mutation or export of sensitive identifiers.

For any future write, use a dedicated operation such as `admin.moderationCase.resolve` with a case ID, expected circle scope, `keep | remove`, bounded Unicode-code-point note, request ID/idempotency, and server-derived actor. It must invoke the mobile service or an equivalent restricted adapter in the actual mobile source transaction, then record a separate admin audit event. It must not issue generic SQL UPDATE/DELETE or write an unenforced `circles_admin.entity_state` overlay: the mobile tables are the source of truth for this lifecycle.

## Risks and implementation notes

1. The current admin Reports page is semantically incompatible with mobile cases. Do not relabel `AdminReport` or map `resolved/dismissed` to `kept/removed`; add a separate DTO and query contract.
2. Platform operator roles are not mobile circle memberships. A platform actor supplied as `viewerId` would be an authorization bug unless a deliberate cross-circle authority path is implemented and audited.
3. `remove` is consequential: the mobile service deletes the current circle post through its authorized social helper and then records an immutable final action. Require a confirmation and reason, preserve exact retry behavior, and never present a reversible “restore case” control.
4. A missing `postId` is expected after deletion, not proof that the case is invalid. Continue to show aggregate history while suppressing unavailable content.
5. The source migration grants the runtime role broad table privileges and uses permissive true policies; admin access must not inherit or broaden those grants. Keep the admin DB path read-only for source tables unless a reviewed named adapter is used.
6. Pagination should follow mobile’s bounded cursor model (default 20, max 50, descending ID) rather than loading the entire history into the existing 100-row snapshot. Detail/history must remain bounded (mobile history max 20).
7. Keep the platform report-review queue separate. If one user action affects both systems, orchestrate explicit named operations and audit both outcomes; do not silently couple them through a generic post status action.

## Evidence paths

- `/home/ubuntu/circladmin/docs/supabase-schema-snapshot.json`
- `/home/ubuntu/circladmin/shared/admin.ts`
- `/home/ubuntu/circladmin/server/admin/service.ts`
- `/home/ubuntu/circladmin/server/admin/validation.ts`
- `/home/ubuntu/circladmin/client/src/pages/admin/Operations.tsx`
- `/home/ubuntu/circles-source/drizzle/moderation-schema.ts`
- `/home/ubuntu/circles-source/server/moderation-events.ts`
- `/home/ubuntu/circles-source/server/moderation-service.ts`
- `/home/ubuntu/circles-source/shared/moderation.ts`
- `/home/ubuntu/circles-source/operations/migrations/0012_circles_moderation.sql`
