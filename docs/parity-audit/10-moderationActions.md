**Author:** Grok.

# Read-only parity audit: `circles_app.moderationActions`

**Scope.** This audit covers only `circles_app.moderationActions` and the directly related `moderationCases`, mobile moderation service/router, and existing admin report/action seams. It uses the local metadata snapshot and source files only; no Supabase, credentials, services, browser, production writes, or implementation changes were used.

## Actual table contract

`circles_app.moderationActions` is an RLS-forced table with six columns:

- `id` — integer identity primary key.
- `caseId` — required integer FK to `circles_app.moderationCases(id)` with `ON DELETE CASCADE`.
- `reviewerId` — nullable integer FK to `circles_app.users(id)` with `ON DELETE SET NULL`.
- `decision` — required `varchar(16)`, constrained to exactly `keep` or `remove`.
- `note` — required `varchar(500)`; the mobile service trims it and measures the limit in Unicode code points. Blank notes normalize to the empty string.
- `createdAt` — required timestamptz, default `now()`.

`caseId` is unique (`moderation_actions_case_unique`), so the intended invariant is one final action per case, not an editable action history or general CRUD log. There are supporting indexes on `(caseId, id DESC)` and `reviewerId`. The snapshot shows the runtime role policy as `FOR ALL USING (true) WITH CHECK (true)`, but the reviewed migration explicitly revokes `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, and `TRIGGER` from `circles_app_runtime`, granting only `SELECT, INSERT`; this least-privilege grant boundary is important and should not be widened.

The table deliberately stores no reporter identity, report body, post text/media, operator UUID, or platform-admin metadata. Reviewer identity is a mobile `users.id`, not a `circles_admin.operators.id`.

## Direct mobile invariants and authorization

`server/moderation-service.ts` is the authoritative path. Reads lock/check the exact circle and require the current authenticated mobile user to be that circle's owner or moderator. `viewerScope` is only a stale-account/cache-affinity check and never an identity source. Detail returns bounded action history (maximum 20), decision, note, created time, and a profile-derived reviewer display name; it deliberately does not fall back to private `users.name` when the profile is absent.

Resolution is a named `resolveModerationCase` operation, not a table update. It rechecks exact-circle authority under a transaction, rejects a subject reviewing their own post, locks the case, and treats an exact retry (same decision and note) as idempotent. A conflicting decision or note is rejected; final cases are not reopened by later reports. For `remove`, the service calls `deleteCirclePostForModeration` in the same transaction before inserting the action and marking the case `removed`. The action insert and case transition therefore preserve the mobile deletion/status invariant. The unique case constraint is a final safety net, not a substitute for this service.

Case creation in `moderation-events.ts` aggregates legacy reports by circle/post, retains only bounded reason aggregates, and intentionally does not change final status, resolved time, or action history when later reports arrive.

## Existing admin coverage and gaps

The admin shared contract has no `AdminModerationAction` DTO and no `moderationActions` query. `AdminReport` is a different shape (`open/reviewing/resolved/dismissed`, operator reviewer/note) and the console snapshot reads `circles_admin.report_reviews`. `report.resolve` inserts into that admin overlay; it does not call the mobile moderation router/service and does not insert into `circles_app.moderationActions`. The UI's “Remove and resolve” separately queues `post.status` and then `report.resolve`, which is not the mobile transaction that removes the current post and records one immutable `keep/remove` action. It can therefore diverge from the actual mobile case/action state.

The admin console also has no exact-circle scope, mobile reviewer identity mapping, mobile case detail/history DTO, or handling for `caseId`/`sourcePostId` after a post FK is cleared. Its report status vocabulary and `reviewing` transition do not exist in `moderationActions`. Existing `entity_state` desired-state overlays for posts are not an acceptable substitute for the mobile service’s restricted named operation.

## Safe exposure and protected fields

**Safe bounded read fields, only through a dedicated DTO/query:** action `id`, `caseId` only when the parent case is authorized and in a bounded page/detail response, decision (`keep`/`remove`), `createdAt`, and a bounded note where the viewer is authorized to see moderator notes. Reviewer may be represented as a minimal profile display (`reviewer.id`/display name) or redacted/“former reviewer”; never expose the raw account identity as a general directory field. Prefer aggregates (case status, report count, reason counts, action count/latest decision/time) for platform operations and analysts.

**Protected fields and relationships:** direct table writes; `reviewerId` assignment supplied by a caller; `caseId` without exact circle-parent authorization; action `id` or `createdAt` rewriting; decision rewriting; note rewriting; deletion; reporter identities; raw reports; private-account activity, follows, bookmarks, DMs, or broad account behavior; post content/media outside the authorized moderation detail; and any inferred platform-operator-to-mobile-user identity. Do not expose `subjectUserId` or private-circle material in broad admin discovery without a separate, explicitly scoped policy.

## Allowed platform operations (least privilege)

- **Platform owner:** read bounded moderation aggregates and, only with an approved mobile-user/circle authorization mapping, invoke a named `resolveModerationCase`-equivalent operation for an exact circle/case. The operation must recheck current mobile authority, self-review, final-state, case-parent, and post-target invariants in the mobile transaction. No direct `INSERT`, `UPDATE`, or `DELETE` on `moderationActions`; no arbitrary note/decision editing; no bulk cross-circle action.
- **Platform admin:** same bounded reads. Write should be denied by default unless the product explicitly establishes a reviewed, current mobile authorization mapping; platform-admin status alone must not grant circle moderation authority. If enabled later, use the same restricted named operation and per-case authorization checks, not an overlay.
- **Platform moderator:** read/write only for exact circles where the corresponding authenticated mobile identity is currently owner/moderator. A console role named `moderator` alone is insufficient because the mobile service authorizes membership in the target circle, not a global operator role. No cross-circle queue or broad private-account inspection.
- **Analyst:** read-only aggregate queue metrics and bounded case/action counts/status/time, with notes, reviewer identity, post body/media, reporter identity, and private-account behavior omitted or redacted. No writes.

All privileged requests need a bounded reason where applicable, fresh session/role checks at the serialized mutation boundary, idempotency/request replay protection, exact parent scoping, and audit metadata in the admin control plane without pretending that metadata is the mobile action row.

## Risks

The main parity risk is recording a decision in `circles_admin.report_reviews` while the mobile case remains open or resolves differently. Separate post removal and report resolution can produce partial outcomes, and direct table CRUD could violate immutability or bypass self-review/current-membership checks. `ON DELETE CASCADE` means deleting a case destroys its action; `reviewerId ON DELETE SET NULL` can intentionally turn a former reviewer into an anonymous historical action, so neither relationship should be used for broad identity export. `remove` is consequential: it changes mobile post visibility/deletion and must not be represented as provider-object erasure. Notes may contain sensitive moderation context and must remain bounded and role-scoped.

## Recommended parity contract

Add a read-only, bounded mobile moderation DTO only if the admin product truly needs this table, with explicit exact-circle scope and redaction rules. Replace `report.resolve` for mobile-backed cases with a named adapter that calls the mobile domain service (or an equivalent restricted server operation) and returns the authoritative mobile result. Keep admin audit entries as audit entries, not as a source-of-truth overlay. Do not grant broad CRUD or add an admin-side mirror table for `moderationActions`.
