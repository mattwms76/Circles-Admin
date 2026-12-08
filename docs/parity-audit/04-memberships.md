**Author:** Grok.

# `circles_app.memberships` parity audit

**Scope.** Read-only audit of the selected current mobile model only: `circles_app.memberships`. The alternate `public.circle_memberships` UUID model is out of scope. No Supabase queries, credentials, production changes, implementation edits, Git operations, dependency installs, services, or browser use were performed.

## Actual schema and semantics

The metadata snapshot describes a six-column table with RLS enabled but not forced:

- `id integer` identity primary key.
- `circleId integer NOT NULL`, foreign key to `circles_app.circles(id)` with `ON DELETE CASCADE`.
- `userId integer NOT NULL`, foreign key to `circles_app.users(id)` with `ON DELETE CASCADE`.
- `role circles_app.membership_role NOT NULL DEFAULT 'member'`.
- `createdAt timestamptz NOT NULL DEFAULT now()`.
- `updatedAt timestamptz NOT NULL DEFAULT now()`.

The mobile Drizzle schema and initial SQL define `membership_role` as `owner`, `moderator`, `member`, or `pending`. `UNIQUE (circleId, userId)` prevents duplicate membership rows; `memberships_user_role_idx` supports user/role lookups. The snapshot shows `runtime_memberships_policy` as `FOR ALL TO circles_app_runtime USING (true) WITH CHECK (true)`, so the runtime database identity is intentionally broad and service-layer authorization is essential. There is no membership status, approval timestamp, reason, ban, payment, or privacy field: `pending` is represented by `role` and approval changes it to `member`.

## Existing seams and gaps

The admin shared contract already maps a bounded membership preview as `AdminMember { id, name, avatar, role }` nested in `AdminCircle.membership`, and the service reads at most 20 members per circle. It filters roles to the four mobile values and withholds member previews from analysts. The current `Circles` UI renders names, avatars, and role badges but provides no membership page, pagination, pending filter, member target IDs, or membership actions. The admin `AdminAction` union, parser, `actionTarget`, `requiresMobileEnforcement`, and `canAct` contain no membership action. `loadAdminSnapshot` also has no dedicated membership DTO or aggregate breakdown; it only counts all membership rows and samples the first 20 rows per circle.

The current preview query uses `ORDER BY m.id` and a fixed cap rather than the mobile service's cursor contract (`createdAt,id`). It exposes member identity for every non-analyst role that can see private circle metadata, without a membership-specific purpose limitation. It also does not distinguish pending members in a dedicated operational queue. The existing admin control plane writes only `circles_admin.entity_state`; it explicitly leaves source tables SELECT-only and reports mobile enforcement as pending/awaiting adapter. Therefore adding generic membership CRUD to the console would be unsafe and would not affect the mobile app.

## Authoritative mobile operations and invariants

`server/social-service.ts` is the source of truth. `setCircleMembership` is the desired-state join/leave writer: it locks the parent circle row, inserts `pending` for private-circle requests or `member` for public-circle joins, deletes non-owner memberships on leave, rejects owner leave, uses the unique key for convergence, and re-reads the persisted role. `createCircle` creates the circle and owner membership in one transaction.

`listMembers`/`listMembersPage` allow public-circle reads to everyone, require an approved role for private-circle reads, hide `pending` rows except from an owner or moderator, and return display-profile data with viewer-aware profile authorization. `setMemberRole` permits only an owner to change a non-owner approved member between `moderator` and `member`; it cannot act on an owner or pending row. `removeMember` permits an owner to remove non-owners and a moderator to remove only `member` or `pending`; neither can remove an owner or peer moderator. `approveMember` permits an owner or moderator to transition only `pending -> member` and records `membership_approved` activity. Each protected mutation locks the circle and rechecks live actor/target roles in the transaction.

## Safe fields and protected fields

**Safe, purpose-limited admin fields:** numeric `membershipId` only where needed for audit correlation; `circleId`; `userId` as an internal target identifier (not a broad export key); role; `createdAt`; `updatedAt`; bounded member display name/avatar only for an authorized, targeted circle view; aggregate counts for owner/moderator/member/pending and total members; and a derived `pending` count. Prefer a DTO that omits raw row IDs and returns a stable circle/user reference plus role and timestamps only when an action or review requires them.

**Protected fields and data paths:** unrestricted membership rows; bulk user-to-circle relationship exports; account-wide membership history; private-circle member names/avatars to analysts or broad search; any email, open ID, profile private fields, onboarding interests, follows, bookmarks, activity items, notification preferences, or message/conversation data joined through a membership; arbitrary `circleId/userId/role` updates; direct inserts/deletes/updates; owner reassignment; owner removal; moderator-to-moderator removal; pending approval outside the mobile service; and any inferred account behavior from membership joins. Do not expose private membership requests or applicant identity beyond a tightly scoped operational review. Membership changes can reveal sensitive association and private-community participation even without financial fields.

## Recommended admin contract

- **Owner:** read aggregate membership health and targeted membership details for a selected circle; review pending requests; invoke named, audited `approve`, `setRole`, and `remove` operations subject to the mobile invariants. Owner provisioning/reassignment must remain unavailable; the owner membership is protected.
- **Admin:** read targeted membership details for support/safety cases only, ideally with the same circle scope and privacy redaction as the owner; no routine global member export. Do not grant platform admins direct role mutation unless a separately designed mobile adapter invokes the named mobile services and preserves owner/moderator rules. A platform admin may have an audited emergency operation only if explicitly approved, scoped, and transactionally enforced in mobile source.
- **Moderator:** no platform-wide membership browsing or role administration. At most, read a circle-scoped pending queue/approved-member aggregate for an explicitly authorized moderation case. Do not permit platform moderator actions to impersonate a circle owner or bypass the mobile service's target-role checks.
- **Analyst:** aggregate counts only (preferably public/approved totals and pending counts without private applicant identity); no member names, avatars, user IDs, pending queue, or writes.

Safe named operations, if parity is later implemented, are `membership.approve`, `membership.setRole` with only `moderator|member`, and `membership.remove`, each requiring `circleId`, `targetUserId`, a bounded reason, request-id idempotency, and a fresh live authorization check. `membership.join`/`leave` should not be admin actions. All operations must call the mobile domain service or an equivalent restricted adapter over the actual `circles_app.memberships` table, not `circles_admin.entity_state` or generic CRUD. Enforce same-parent lookup, serializable/parent-row locking, role transition allowlists, owner protections, audit logging, and safe not-found/foreign-target behavior.

## Risks

Membership rows are relationship-sensitive personal data: a broad console list can disclose private-circle participation and pending requests. Direct role edits can create orphaned ownership, unauthorized moderation, stale private-content access, or inconsistent approval activity. Direct deletion can remove an owner or bypass the parent-lock race protections. A platform-level suspend or delete of a user/circle cascades into memberships, so membership audit must remain read-only with respect to those lifecycle operations. No payment or financial columns exist in this table, but membership changes can affect access to private content and therefore have privacy and safety impact. No broad CRUD grant is safe.

## Bottom line

Current parity is read-only and partial: circle pages show a bounded, non-paginated membership preview and aggregate total, but there is no membership DTO/action/query surface or mobile enforcement adapter. Keep the existing preview narrowly scoped and consider replacing it with aggregates plus targeted, authorization-aware details. Any future writes must be named operations delegated to `social-service.ts` (`setCircleMembership`, `approveMember`, `setMemberRole`, `removeMember`) with fresh live role checks, circle locking, activity side effects, idempotency, and immutable audit records; do not add direct admin-table CRUD or desired-state overlays.
