**Author:** Grok.

# Circles mobile-schema parity

## Verified scope

The selected model is **`circles_app` only**, in Supabase project `vvclcsqletcxzoaayqzq`. The alternate `public`/`private` UUID models are not administered or merged with the mobile app’s integer/operator identities.

The metadata-only inspection on 24 October 2026 captures **27 tables, 183 columns, eight enums, 95 table constraints and 70 indexes**. The generated contract includes actual PostgreSQL types, nullability, defaults, identity attributes, varchar bounds, enum values, foreign keys, unique/check constraints and RLS definitions. `NOT VALID` constraints remain identified as unvalidated; they do not prove historical-row validity.

A fresh metadata check confirms UTF-8, 27 source tables and **zero production `circles_admin` tables**. The inspecting Supabase `postgres` principal is not a superuser. No production application records were inspected or changed, and no live schema/permission changes were performed.

## Complete table coverage

Administration is not unrestricted CRUD. Every selected table has an explicit policy, with protected values withheld rather than fabricated.

| Handling                       | Selected tables                                                                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Searchable source directories  | `users`, `profiles`, `circles`, `posts`, `streams`                                                                                                                                        |
| Parent-scoped resources        | `memberships`, `comments`, `reports`, `moderationCases`, `moderationActions`, `liveChat`                                                                                                  |
| De-identified aggregates       | `activeHostLeases`, `activityItems`, `bookmarks`, `follows`, `liveViewers`, `reactions`, `socialUploads`                                                                                  |
| Protected/system metadata only | `_dataMigrations`, `activityCirclePreferences`, `activityPreferences`, `applicationSessions`, `conversationParticipants`, `conversations`, `liveSignals`, `messages`, `socialSeedMarkers` |

Live Users, Circles, Content, Reports and Live navigation opens the source-backed workspace. Server search and pagination can find historical records beyond the old 100-row summary; page sizes are bounded to 50. Overview retains a bounded recent summary, with separate 90-day analytics and platform aggregates. The Data & schema page exposes the complete selected structure and clearly distinguishes captured evidence from current authenticated runtime introspection.

Private messages/conversations, session fingerprints, signaling payloads, upload/post-media storage locators, private onboarding/preferences and raw account relationship histories are not broad browsing/export fields. Reporter identity is confined to a boolean server-side authorization helper. Report reasons require current source-circle moderation authority. Analyst permissions remain read-only and exclude sensitive detail/content. Scoped circle home fields are returned only to an authorized non-analyst owner/moderator of that exact circle.

## Native actions

The eight named source operations are public-profile correction; circle welcome/rules editing; same-circle pin/clear; pending-member approval; owner-approved member/moderator role changes; protected membership removal; immutable keep/remove moderation resolution; and source-platform-admin stream force-end.

Profile correction targets **`users.id`**, not a profile row ID, and preserves private onboarding/media fields. Membership operations explicitly accept **`userId`**, not a membership row ID. Circle home and pin changes are independent. The current app’s text semantics are preserved: 2,000 Unicode code points for welcome text, ten single-line rules of at most 300 code points each, and ASCII-only case folding for normalized rule uniqueness.

Each native mutation revalidates a durable active session, operator role and real source-resource authority at a serialized transaction boundary, uses a required audit reason and idempotency key, and preserves immutable audit/history. Replaying an old receipt after loss of circle authority is rejected rather than falsely acknowledged. A console role does not confer circle ownership or moderation.

Native post removal holds the post for 90 days instead of deleting it (product rule, 3 Dec 2026; `REMOVED_CONTENT_HOLD_DAYS` in `shared/removal-hold.ts`). Once the prepared artifact `integration/prepared-removal-hold-20261203/001_native_removal_hold.sql` is approved and applied, `moderation.resolve` with `remove` writes the same `circles_app."contentTakedowns"` row the app's own circle-moderation removal writes (`source = 'circle_moderation'`, `"purgeAfter" = now() + 90 days`), hiding the post from everyone while keeping it restorable and appealable. The mobile purge job deletes the post, its dependent rows and media after `"purgeAfter"` unless an appeal is still pending, and stamps `"purgedAt"` on the takedown tombstone; the moderation case, actions, appeals and audit rows are kept. `native_post_restore` (same name as PR #67's `post.restore`) lifts a hold and refuses once `"purgedAt"` is set, and never lifts an author's own deletion. Until that artifact is applied, the live console detects that `circles_admin.native_post_removal_hold` is missing, reports `removalMode = "delete"` on moderation cases, and keeps describing native removal as irreversible, because it still is. The captured schema contract is pinned to mobile 0037 and does not yet include `contentTakedowns` or `moderationAppeals`; the hold is gated on the installed routine rather than on the pinned contract. Stream force-end changes the actual source lifecycle and clears matching host leases/signaling, rather than writing an overlay.

The current model has **no suspension, verification, circle-pause or soft-delete/restore fields**. Those demo controls are disabled in live UI and must not be represented as existing Supabase state. Team/settings writes persist in the separate administrator control plane; mobile feature-switch enforcement still requires a separately deployed consumer. Onboarding/preferences, media ownership and account-auth fields are not administrator-editable; comments are scoped read-only resources.

## Readiness and security

Live readiness compares the exact selected schema and separately checks native function signatures, ownership, SECURITY DEFINER search paths, runtime EXECUTE/public denial, sealed-role attributes, role separation, dependencies and narrow column privileges. It does not claim a mutation has executed merely because a function exists.

The dedicated runtime role has no direct source INSERT/UPDATE/DELETE privileges. The non-login native executor gets only the dependencies needed by its fixed named routines. Identity/session timestamp UPDATE privileges qualify required row locks, with restrictive denial of actual updates and all identity/auth columns denied. The source users table’s actual RLS flags are preserved rather than incorrectly forcing a different authentication model. Temporary SET/schema-CREATE authority used by the non-superuser owner to install routines is cleaned up within the migration transaction.

## Validation evidence

`pnpm check`, **90 unit/rendering/HTTP tests**, and `pnpm build` pass. The build includes the certificate-verified PostgreSQL server and production frontend. All **11 page routes** are declared for Preview.

The UTF-8, Unix-socket-only disposable PostgreSQL rehearsal passes **12 control-plane checks and 13 native source-parity checks**. It uses a non-superuser owner with the verified Supabase capability shape, all current source tables/columns/constraints/indexes/RLS, the inspected message-author authorization trigger, and synthetic fixtures only. Checks cover historical pagination, protected resource/locator denial, preserved private fields, unequal/colliding profile/member IDs, enum role updates, outsider/peer/self/owner protections, selected-circle reads, Unicode limits, revoked-scope replay, immutable auditing, moderation cascades, lease/signaling cleanup and durable logout.

This is source-shaped PostgreSQL 16 validation, **not execution against Supabase PostgreSQL 17 with real accounts**, and it does not reproduce every deployed cron/provider/storage function.

## Remaining live activation

The application’s runtime database credential is still absent, and production lacks the separate administrator schema/roles/routines. Apply the reviewed additive scripts only after production change approval; provision a real linked owner, set the dedicated credential and exact frontend origin, and verify the real account/role/logout flows. Follow `production-activation.md`.

The implementation is schema-aligned and tested. **Full live parity is not claimed until those activation and real-account checks are complete.**
