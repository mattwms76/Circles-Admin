**Author:** Grok.

# `circles_app.follows` parity audit

**Scope.** Read-only audit of the current mobile-model table `circles_app.follows` only. This is not the separate public/private UUID `public.follows` model.

## Actual schema and semantics

`circles_app.follows` is an RLS-enabled, non-forced table with exactly four non-null fields:

- `id integer` — generated identity primary key.
- `followerId integer` — FK to `circles_app.users(id)`, `ON DELETE CASCADE`.
- `followingId integer` — FK to `circles_app.users(id)`, `ON DELETE CASCADE`.
- `createdAt timestamptz NOT NULL DEFAULT now()`.

The pair `(followerId, followingId)` has a validated unique constraint, and `followingId` has a supporting index. `follows_not_self_check` exists as `CHECK (followerId <> followingId)` but is **NOT VALID** in the metadata snapshot; the mobile Drizzle schema declares the same check for future writes. There are no status, approval, notification, privacy, or soft-delete fields and no enum. Deleting either referenced user cascades the relationship.

The current mobile baseline gives the runtime role an `ALL` policy with `USING (true)` and `WITH CHECK (true)`, so the application/service layer is the effective invariant boundary. This policy is not an appropriate reason to grant the admin console broad direct CRUD.

## Current mobile authorization and domain service

`/home/ubuntu/circles-source/server/social-service.ts` exposes `toggleFollow(userId, targetUserId, desiredFollowing?)`. It rejects self-follow, verifies the target user exists, then performs the insert/delete inside a transaction. The desired-state form is idempotent for retries; inserts use `ON CONFLICT DO NOTHING` against the follower/following unique key. The legacy omitted-desired-state form derives the inverse of the row observed by that transaction. The service therefore preserves the mobile contract and should remain the only path for user-facing follow mutations.

The same service exposes aggregate profile counts (`followers`, `following`) and a viewer-scoped `isFollowing` flag. Following-feed queries use only the authenticated viewer's own `followerId` to select followed authors. These are account-sensitive behaviors; raw relationship enumeration is not suitable for the broad admin snapshot.

## Existing admin parity

The current admin contract in `/home/ubuntu/circladmin/shared/admin.ts` has no follows entity, DTO, page, or `AdminAction` variant. `loadAdminSnapshot` in `server/admin/service.ts` does not select follows or expose follower/following aggregates. `validation.ts`, `actionTarget`, `requiresMobileEnforcement`, and `canAct` have no follows cases. `client/src/pages/admin/Operations.tsx` has no follows view or action controls. The current admin implementation writes desired state to `circles_admin.entity_state` for supported user/circle/post/stream controls and explicitly keeps mobile source tables SELECT-only; follows is not represented even as a desired-state overlay.

## Safe admin contract

Prefer a bounded read-only **aggregate** rather than raw account-behavior disclosure:

- Platform owner/admin: read bounded, time-windowed totals such as total follows, follows created per day, and optionally per-user follower/following counts when investigating a specific non-private operational case. A tightly scoped lookup may return only relationship counts plus `createdAt` range/count summaries.
- Moderator: no routine follows enumeration; allow only a tightly scoped aggregate needed to understand abuse or impersonation signals, with the same privacy minimization and audit trail.
- Analyst: aggregate-only, de-identified/time-bucketed metrics; no user-pair edges or account-level follow history.
- No role should receive an unbounded follower graph, bulk export, broad list of `followerId`/`followingId` pairs, or cross-account activity timeline.

Safe source fields, when a narrowly scoped operational read is justified, are `createdAt` and derived counts. `id` is an internal row identifier and should not be exposed by default. `followerId` and `followingId` are protected relationship edges, not ordinary admin display fields.

## Allowed operations (no broad CRUD)

- Read-only, bounded aggregate counts and trends from the mobile table, subject to role, purpose, pagination/time bounds, privacy minimization, and an audit entry for account-scoped access.
- Owner/admin: investigate one explicitly selected user using aggregate follower/following counts and a bounded, necessity-based relationship check; avoid returning the full opposite-side list.
- Owner/admin, and moderator only when tied to a documented abuse case: request a named **desired-state** operation to remove one specific follow edge through a mobile-owned/restricted service operation, after fresh authorization and existence/target checks. This should be exceptional moderation tooling, not a generic edit form.
- No admin insertion, arbitrary reassignment of `followerId`/`followingId`, timestamp editing, bulk deletion, or direct table update/delete. Admin actions must not silently create follows on behalf of users.
- Analyst: no write operations.

Any future mobile-affecting mutation must be a restricted named operation backed by the actual mobile service/table transaction, not an unenforced `circles_admin.entity_state` overlay. It must re-check the live actor/operator authorization at the transaction boundary, validate both user IDs, reject self edges, preserve the unique constraint, define whether only removal is allowed, and emit an audit record with reason and target pair minimization.

## Protected fields and risks

`followerId` and `followingId` reveal a social graph and can expose private account behavior, mutual-follow status, relationship inference, harassment/stalking patterns, or sensitive activity when joined to notifications, direct messages, feeds, bookmarks, or activity. `createdAt` can reveal a person's activity timing and should be bounded/redacted for analysts. `id` must not become a public/admin correlation identifier. Do not expose raw rows from the admin snapshot, CSV export, global search, or audit note.

Relationship deletion is irreversible at the edge level (the row is deleted; user deletion cascades all edges). Incorrect removal can change feeds, mutual-follow messaging eligibility, notifications, and other downstream behavior. There is no financial field, but privacy and safety impact is high. Do not infer a block, moderation status, consent, or account suspension from absence of a follow row.

## Gaps and implementation notes

1. Add no broad follows CRUD page. The present admin console has no follows DTO/query/UI/action seam, which is a privacy-safe omission but a parity gap if operational investigation is required.
2. Define a minimal aggregate DTO separately from `AdminUser`; do not append raw follower/following arrays to broad user records. Include explicit account scope, time bounds, role redaction, and limits.
3. Add a dedicated read query with bounded `LIMIT`/pagination or aggregate-only SQL and private-account filtering policy agreed with mobile authorization. Avoid returning relationship edges to analyst or bulk exports.
4. If moderation removal is approved, add a named action such as `follow.remove` only after the mobile service exposes an authoritative restricted operation. Reuse the mobile transaction/invariants rather than direct admin SQL; add fresh authorization, self/target checks, idempotency, audit reason, and conflict handling.
5. Do not claim the `follows_not_self_check` is fully data-certified: the snapshot marks it NOT VALID. Existing rows may not have been scanned, although the current service rejects new self-follows and the Drizzle schema declares the check.
6. The admin readiness list currently omits `circles_app.follows`; adding follow operations would require an explicit readiness/health contract and source-equivalent tests, without querying production in this audit.
7. Preserve the distinction from `public.follows` UUID policies. Do not copy public-model policies or identifiers into this mobile-model admin contract.
