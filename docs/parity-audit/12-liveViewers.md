**Author:** Grok.

# `circles_app.liveViewers` admin parity audit

**Scope:** Read-only audit of the selected mobile-model table `circles_app."liveViewers"`; no Supabase query, credentials, implementation edit, production change, service start, dependency install, Git operation, or browser use.

## Actual schema and semantics

`liveViewers` is a durable presence/lease table with exactly these fields:

- `streamId integer NOT NULL`
- `userId integer NOT NULL`
- `joinedAt timestamptz NOT NULL DEFAULT now()`
- `lastSeenAt timestamptz NOT NULL DEFAULT now()`
- `generation integer NOT NULL DEFAULT 1`
- `leftAt timestamptz NULL`

The only recorded table constraint is the primary key `("streamId", "userId")`; the metadata snapshot records no foreign keys or check constraints for this table. RLS is enabled but not forced. The snapshot policy is `runtime_live_viewers_policy`, `FOR ALL` for `circles_app_runtime` with `USING (true)` and `WITH CHECK (true)`, so the application service—not a broad admin SQL grant—must remain the authorization boundary.

Mobile Drizzle comments and `server/live-router.ts` establish the actual meaning:

- A row represents one user’s presence for one stream. A row with `leftAt IS NULL` is the active participant candidate; admin stream counts additionally require `lastSeenAt` within the viewer lease window.
- `joinedAt` is reset on each fresh/rejoin lifecycle, `lastSeenAt` is renewed only by authenticated heartbeat, and `leftAt` is written on a successful leave. This is not an immutable attendance log.
- `generation` is a positive media-session version. Join increments/replaces it, heartbeat and leave require the current generation, and stale generations fail closed. It protects against stale cleanup/reload races; it is not a user-facing enum.
- The mobile service locks the stream row before join, heartbeat, leave, signaling, and chat writes. Join checks authenticated identity, stream liveness/host lease, circle access, readiness, and direct-audience capacity. A host does not create a viewer row. A viewer cannot leave as host; the host must end the stream.
- `stream.end` atomically ends the host-owned stream and purges live signals, but the existing admin service only records an `entity_state` desired status for the stream. It does not mutate `liveViewers` or the mobile `streams` source row.

## Existing admin surface and gaps

The admin snapshot has `AdminStream.viewers: number`, populated by a bounded stream query using `count(*)` on `liveViewers` where `streamId` matches and `leftAt IS NULL`; it does **not** apply the mobile lease freshness predicate (`lastSeenAt > now() - VIEWER_LEASE_MS`). Therefore the current count can include abandoned/stale rows until mobile cleanup or a future query corrects it. `AdminStream` has no viewer detail or freshness field.

`shared/admin.ts`, `server/admin/validation.ts`, `server/admin/service.ts`, and `Operations.tsx` contain no `liveViewers` DTO, route, action, or per-viewer UI. The Live page displays only stream identity, status, aggregate viewer count, and an `stream.end` control. There is no admin query for `userId`, `joinedAt`, `lastSeenAt`, `generation`, or `leftAt`, and no safe console operation for forcing a viewer leave.

The existing `stream.end` action is role-allowed to owner/admin/moderator (analyst is read-only), requires an audit note and target existence, and is blocked until mobile enforcement integration is activated. Its current desired-state overlay must not be treated as proof that the mobile stream or viewer rows changed.

## Safe contract

### Safe read fields

A narrowly scoped operational DTO may expose, only for an explicitly selected stream and only after the stream’s privacy/authorization policy is applied:

- `streamId` (opaque admin target ID)
- bounded aggregate `activeViewerCount`, calculated with both `leftAt IS NULL` and the mobile lease-freshness cutoff
- optionally `lastViewerActivityAt` as an aggregate, not a per-account timeline
- optionally bounded, redacted viewer presence details containing an opaque/stable user reference, display name, and coarse presence state (`active`/`stale`) only when a documented incident/support need justifies it

For analyst and routine dashboards, prefer aggregate count and freshness only. Do not return raw account activity across streams.

### Protected fields

Never make these broad admin-editable or exportable: `userId` as a searchable account-activity dimension; exact `joinedAt`, `lastSeenAt`, and `leftAt` timelines; `generation`; raw row existence for private streams; or any signaling/chat/media payload related to a viewer. Do not expose private-circle viewer identities to analysts, and do not combine this table with follows, bookmarks, activity, direct conversations, or other account-specific behavior. Do not infer identity or authority from caller-supplied user IDs.

## Allowed admin operations (least privilege)

- **Owner/admin/moderator/analyst:** read the selected stream’s privacy-safe aggregate active-viewer count, with a bounded result and lease freshness. Analysts should receive aggregate-only data.
- **Owner/admin/moderator:** read a tightly scoped, bounded viewer-presence diagnostic only for an approved support/moderation incident, with privacy redaction, no cross-stream search, no bulk export, and an audit entry for access if the product adds such access.
- **Owner/admin/moderator:** end an active broadcast through the existing named `stream.end` operation, subject to current operator authorization, self/target checks, reason capture, idempotency, and mobile enforcement readiness. This is a stream operation, not a `liveViewers` CRUD grant.
- **No admin role:** direct insert/update/delete of `liveViewers`, manual generation changes, manual heartbeat/leave simulation, or per-viewer kick mutation in the console today.

If a future “remove viewer” capability is required, add a named mobile-domain operation that authenticates the operator, locks the stream row, validates current stream/privacy/host state, records an explicit revocation/leave intent, and lets the mobile service perform generation-safe cleanup. It must not be implemented as an admin overlay update to `leftAt`.

## Ownership protections and risks

- Keep all lifecycle writes in `server/live-router.ts` (or a directly owned mobile service) because stream-row locking plus generation CAS prevents stale reloads, duplicate joins, and cleanup races. A console-side SQL update can incorrectly resurrect, terminate, or invalidate a newer media session.
- Do not treat `leftAt IS NULL` alone as “currently watching”; use the same lease freshness semantics as mobile. A stale count can misstate audience size and could undermine the direct-P2P capacity guard.
- Require stream scoping before any viewer lookup and preserve private-circle access controls. Missing, foreign, and unauthorized stream targets should be indistinguishable where appropriate; never use an arbitrary `userId` to probe private presence.
- Viewer presence is privacy-sensitive behavioral data. Exact timestamps can reveal participation patterns; per-account lists can expose private-circle membership and activity. Retain aggregate-first defaults and strict bounds.
- Ending a broadcast is disruptive and can terminate media for every viewer. It is not irreversible data deletion, but it has immediate user impact and must remain a separately confirmed, audited named action. It must not claim playback/provider cleanup.
- There are no financial fields in this table. Privacy, safety, operational availability, and media-session integrity are the material risks; raw signaling and chat remain outside this audit’s safe contract.

## Recommended implementation seams

1. Add a separate, minimal admin read DTO/query for stream-scoped aggregate presence; update the existing viewer count predicate to include the mobile freshness cutoff and document the cutoff source.
2. Keep `AdminStream` aggregate-only by default. Add per-viewer details only behind a separately authorized, bounded incident query with explicit private-stream redaction and tests for analyst denial, foreign/private stream denial, and account-activity minimization.
3. Do not add `liveViewers` to `AdminAction`, generic `entity_state`, or broad CRUD handlers. Any future kick/revoke feature must be a restricted named mobile procedure and must preserve stream locks, generation CAS, host-vs-viewer rules, capacity semantics, and audit/idempotency behavior.
4. Treat the current admin `stream.end` desired-state overlay as a parity gap until an activated mobile adapter confirms actual source-table enforcement; do not report it as a `liveViewers` mutation.
