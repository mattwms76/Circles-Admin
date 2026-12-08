**Author:** Grok.

# Read-only parity audit: `circles_app.streams`

**Scope.** This audit covers only `circles_app.streams` and the directly coupled live lifecycle seams in the admin console and selected mobile source. It uses the local metadata snapshot and source inspection only; no Supabase queries, credentials, services, or production changes were used.

## Actual table and semantics

The snapshot describes `circles_app.streams` as RLS-enabled, not forced, with the runtime policy `runtime_streams_policy` granting `ALL` to `circles_app_runtime` with `true` predicates. The only recorded direct constraint is `streams_pkey` on `id`; the snapshot does not record foreign keys or check constraints for this table, so application services—not the metadata alone—are authoritative for lifecycle invariants.

Fields are: `id` integer identity primary key; `hostId` required integer account/user identifier; `title` required varchar (mobile Drizzle schema caps it at 160); nullable `circleId`; required `thumbnail` varchar (mobile cap 2048, default empty string); `status` enum `circles_app.stream_status` with mobile values `live | ended` and default `live`; nullable `readyAt`; required `lastHeartbeatAt` default `now()`; required `hostGeneration` default 1; required `createdAt` default `now()`; nullable `endedAt`. A row remains queryable after ending. `readyAt` distinguishes camera-ready publication from an initial preparing lease; `lastHeartbeatAt` is liveness, and `hostGeneration` invalidates stale media sessions.

Directly related live tables are `activeHostLeases` (one durable lock row per host, current `streamId` and heartbeat), `liveViewers` (composite stream/user presence with generation, lease timestamps, and `leftAt`), `liveSignals` (short-lived WebRTC signaling, including generation-bound payloads), and `liveChat`. They are not safe broad admin CRUD surfaces.

## Current admin contract and coverage

The shared DTO `AdminStream` exposes only `id`, `title`, host display name, circle display name, image/thumbnail, `status: live | ended`, active viewer count, and `startedAt` mapped from `createdAt`. The service query bounds results to 100, counts only `liveViewers` with `leftAt IS NULL`, redacts thumbnails for private circles, and treats an overlay `entity_state.status = ended` as ended in the DTO. The Live page supports search, pagination, no playback, and a confirmation action for `stream.end`.

The current action is `stream.end` with an id and mandatory bounded reason. `canAct` allows owner/admin/moderator to request it and denies analyst writes. Validation accepts only a positive decimal entity id and the action has no host/generation input. `requireTarget` checks existence only. Execution writes `circles_admin.entity_state` and the audit log; it does **not** update `circles_app.streams` or invoke the mobile live router. It reports `awaiting-mobile-adapter` when enforcement is enabled. Therefore the UI is a desired-state/control-plane surface, not proof that the broadcast ended for viewers.

## Safe fields and protected fields

**Safe for a bounded read DTO:** numeric stream id; title (subject to privacy/moderation need and normal length handling); coarse lifecycle status; created-at/start time; bounded active-viewer count; circle id/name only when the operator is authorized to know the private circle exists; host display name/id only when needed for moderation and not as a broad account-activity export; public thumbnail only. Analyst views should prefer counts and coarse status, with no private host/circle identity or thumbnail.

**Protected:** `hostId` as an unrestricted account graph; private-circle association and private thumbnails; `lastHeartbeatAt` (precise presence/availability signal); `readyAt` (camera/readiness timing); `hostGeneration`; `endedAt` where it exposes exact activity timing; `activeHostLeases`; viewer user ids, join/leave/last-seen/generation rows; all `liveSignals` payloads and recipient topology; live chat text, user ids, names, and avatars; any operation that edits title, host, circle, thumbnail, readiness, heartbeat, generation, viewer presence, signals, or chat. Never expose playback/media transport or relay credentials through admin.

## Role-scoped operations

- **Owner:** read bounded operational stream records, including authorized private-circle moderation metadata; inspect aggregate viewer/liveness metrics; request a named force-end operation; view full audit records. Cannot mutate arbitrary stream columns or bypass mobile lifecycle invariants.
- **Platform admin:** same bounded operational read and force-end operation, subject to audit, confirmation, idempotency, and target/existence checks. Private details should be limited to an operational need.
- **Moderator:** read public streams and, if product policy requires moderation of private circles, tightly scoped private stream metadata; request force-end only. No account-history expansion, viewer identity list, chat/signaling access, or stream editing.
- **Analyst:** read-only aggregates/coarse stream status and trend counts. No force-end, private stream detail, host identity enrichment, viewer identities, chat, signaling, or exact presence telemetry.

No role should receive broad CRUD grants on `streams` or related live tables.

## Required ownership and lifecycle protections

The existing mobile service is the invariant boundary. `create` requires an authenticated host, approved circle membership for circle streams, TURN readiness, and one active host lease; it creates an unready row and prevents concurrent live sessions per host. `heartbeat`, `join`, `leave`, signaling, and chat serialize on the stream row. Host end additionally requires the authenticated host and current `hostGeneration`, sets `status = ended` and `endedAt`, deletes stream signals, and releases the host lease when it owns that lease. Expired heartbeat/setup deadlines reconcile stale live rows. Viewer counts require an unleft, unexpired viewer lease. Circle access is rechecked before participation.

An admin force-end cannot safely call the existing host-only `live.end` procedure because it lacks the host session/generation and must not impersonate the host. Add one explicitly named, mobile-owned operation (for example `adminForceEndStream`) behind platform-admin authorization, server-side actor context, target revalidation, and a transaction using the same stream-row/host-lease lock order. It should be idempotent for already-ended rows, set `status`/`endedAt`, purge signaling, release only a lease pointing at that stream, leave historical row data intact, and return an enforcement receipt. It must not accept arbitrary patch fields or caller-supplied host/generation, and it must not be implemented as an unenforced `circles_admin.entity_state` overlay.

## Risks and gaps

1. The current console query and DTO are adequate for a bounded operational list but mix a private-metadata boolean with moderator access; private stream title/host/circle exposure should be explicitly policy-reviewed and redacted for analysts.
2. `stream.end` currently changes only `circles_admin.entity_state`; there is no discovered adapter or mobile named operation consuming it. A successful admin action can therefore leave the mobile broadcast live.
3. Overlay status can mask the actual mobile row status, heartbeat, lease, and enforcement outcome. DTOs should distinguish `reportedStatus`, `requestedStatus`, and `enforcementState` rather than presenting overlay `ended` as fact.
4. `requireTarget` checks only row existence and does not lock/revalidate current lifecycle state or private access at a mobile mutation boundary.
5. The UI does not show exact enforcement result, stale/expired heartbeat state, or an operation receipt; it correctly avoids playback.
6. Snapshot metadata lacks direct FKs/check constraints for `streams`; do not infer database-level ownership or cleanup guarantees from the snapshot. Preserve the service-level invariants and add isolated tests around the admin force-end adapter.
7. Do not add viewer lists, chat/signaling inspection, account-specific follow/bookmark/activity joins, or broad exports; use aggregates and tightly scoped moderation details only.
