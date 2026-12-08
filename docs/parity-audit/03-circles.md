**Author:** Grok.

# circles_app.circles parity audit

**Scope.** Read-only audit of the selected mobile table `circles_app.circles` and directly related admin/mobile seams. No Supabase queries, credentials, production writes, implementation edits, Git operations, services, dependencies, or browser use.

## Actual schema and semantics

`circles_app.circles` is a `BASE TABLE` with RLS enabled and not forced. Columns are: integer identity primary key `id`; required integer `ownerId`; required `name` (`varchar`), `description` (`text`), and `category` (`varchar`); required enum `privacy` (`circle_privacy`, native values `public`/`private`, default `public`); required `image` (`varchar`, default empty string), `color` (`varchar`, default `#ED604A`); `createdAt`/`updatedAt` timestamptz; required `welcomeMessage` text (default empty); required JSONB `rules` (default `[]`); and nullable `pinnedPostId`.

The Drizzle source is `/home/ubuntu/circles-source/drizzle/schema.ts`. `ownerId` references `users(id)` with `ON DELETE RESTRICT`; `pinnedPostId` references `posts(id)` with `ON DELETE SET NULL`. Child references include memberships, posts, conversations, moderation cases, activity preferences/items, and other circle-linked data; memberships/posts/conversations/moderation cases generally cascade on circle deletion. Snapshot metadata records the pinned-post FK and home-content checks as `NOT VALID`, including positive pinned-post IDs, at most 10 rules, single-line/nonblank/length-bounded unique rules, and welcome message length <= 2000. The native service independently validates circle-home input: welcome text and rules are trimmed, rules are single-line, nonblank, bounded, and case-insensitively unique; pinning requires an existing post belonging to the same circle or explicit null.

## Current admin contract and gaps

The shared admin DTO `AdminCircle` exposes only `id`, name, description, category, privacy, an admin-overlay `status`, owner display name, image, color, member/post counts, createdAt, and up to 20 sampled memberships. It omits the native owner ID, updatedAt, welcomeMessage, rules, pinnedPostId, and any explicit content/access-readiness fields. The snapshot query reads the actual mobile table and derives counts, but joins `circles_admin.entity_state` for status. Private image is blanked, but private name/description/category/owner and sampled member names/avatars/roles are still returned to every role except analyst.

The only circle action is `circle.status` (`active`/`paused`). Validation accepts a numeric string ID and note, and `canAct` allows owner/admin but not moderator/analyst. The UI only displays and toggles this overlay status. `executeAdminAction` deliberately keeps source tables SELECT-only and writes `circles_admin.entity_state` plus audit; it does not update `circles_app.circles`, membership, posts, or any mobile enforcement state. `requiresMobileEnforcement` marks this action as awaiting a mobile adapter when enabled, so current writes must not be represented as an effective mobile pause.

There is no admin DTO/query/action for safe editing of native circle metadata or circle-home fields, pinning, membership role changes, membership approval/removal, ownership transfer, or deletion. Broad CRUD would bypass native ownership, same-circle pin checks, membership locks, activity generation, and cascade/privacy consequences.

## Safe read fields and protected fields

**Safe, role-scoped fields:** integer circle ID (as an opaque numeric target, not a public/private UUID); privacy enum; category; public name/description; createdAt/updatedAt; aggregate member/post counts; aggregate operational status only when clearly labelled as an unenforced/admin desired state; and public image/color where disclosure is allowed. For private circles, default to counts and tightly scoped moderation context, not broad discovery. Analyst reads should be aggregate-only and should not expose private circle text, image, member identities, or membership roles.

**Protected:** `ownerId` and ownership/transfer semantics; `privacy` when changing access; `name`, `description`, `category`, `image`, and `color` as owner-controlled content/identity fields; `welcomeMessage` and `rules` as circle-home content; `pinnedPostId` because it is a same-circle post reference; `createdAt`/`updatedAt` and `id`; all membership rows/roles, especially `pending`; private-circle names/descriptions/images and member identities; and all child records linked by cascade. Never expose account-specific follows, bookmarks, or activity behavior through a circle admin listing; use only aggregates or an explicitly scoped, approved-member-safe detail route.

## Allowed operations by role

- **Platform owner:** read bounded operational circle summaries, with private details only when operationally necessary and audited; review aggregate counts and a narrowly capped membership sample for a selected circle. May request named, mobile-enforced operations: pause/reactivate circle activity, and—only if separately designed—moderation-scoped content removal. No direct table CRUD, ownership transfer, privacy change, deletion, arbitrary membership writes, pin writes, or home-content writes without a named operation using native services.
- **Platform admin:** same bounded read class as owner subject to least privilege; may request the same pause/reactivate operation. Current code permits this role, but enforcement is absent until the mobile adapter exists. Admin should not receive unrestricted private-account behavior or direct circle management merely because `canAct` allows `circle.status`.
- **Platform moderator:** read only the selected circle context required for moderation (prefer circle ID, privacy, public metadata, counts, and relevant moderation case/post context). Current snapshot is too broad because `role !== analyst` grants private metadata and member samples. No platform `circle.status`; native mobile moderators/owners may manage circle home and memberships only through current-user, exact-circle services—not through platform moderator identity.
- **Analyst:** public/aggregate circle counts, trends, privacy/status distributions, and audit metadata with private text/member identities redacted. No circle writes.

## Ownership protections and native service seams

Mobile `social-service.ts` creates a circle in a transaction, creates the owner membership, validates image ownership, and defaults the native fields. `lockCircleForProtectedMutation` locks the parent circle row; `updateCircleHome` and `setCirclePinnedPost` re-check current membership and allow only native circle owner/moderator roles. Pinning verifies `postId` belongs to the target circle and uses `null` for unpin. Membership desired-state operations serialize on the circle row, prevent the owner from leaving, and distinguish approved roles (`owner`/`moderator`/`member`) from `pending`. Circle post creation and moderation also re-check exact circle access and reuse the same lock/order. Any future admin mutation affecting mobile data must call restricted named adapters around these domain invariants, with live actor authorization and serializable/idempotent audit—not overlay updates or broad SQL grants.

## Risks and recommended parity contract

The current `circle.status` overlay is the principal parity gap: it can look like a pause in the console while mobile behavior remains unchanged. Treat it as a desired-state request with an explicit pending/enforced/failed state, never as actual status. A real pause operation must define which mobile writes/reads are blocked, preserve existing rows, be reversible, and be enforced at the mobile transaction boundary.

Do not add generic update/delete. If circle-home admin control is approved, expose separate named operations for replacing welcome/rules and setting/clearing a same-circle pin, reusing `normalizeCircleHomeTextInput`, `normalizeCircleHomePinInput`, parent-row locks, current actor/resource authorization, and bounded DTOs. If membership administration is approved, use separate desired-state operations for approve/remove/role changes with owner-protection and activity/invariant handling. Ownership transfer, privacy changes, deletion, and any action that cascades memberships/posts/conversations/moderation cases require explicit product approval, impact preview, confirmation, audit, and recovery design; they are not safe parity defaults.

**Bottom line:** read parity is partial and over-broad for moderator/private data; write parity is not real. Keep source tables SELECT-only from the admin control plane until restricted mobile adapters are implemented and independently verified.
