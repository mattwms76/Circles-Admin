**Author:** Grok.

# API authorization review — accepted five-UI baseline

## Scope and evidence

This is a read-only source review of `accepted-app` at commit `f468e3049ba33ef48913b318e7a21a7f72098838`, tree `74cec3a882098660b45a65f2e24cdb2e54325a69`. The worktree was clean when reviewed. It covers the identity/context/tRPC boundary, social/circle-home/messaging/moderation/live paths, and the registered `/api/media/*` resource route. It does **not** claim a complete audit of every application route, deployed database state, or external provider behavior.

**Result:** the reviewed baseline consistently derives the normal application actor from server-authenticated `ctx.user`, and the ordinary social, message, moderation, and media paths contain concrete resource checks. One source-confirmed live-circle membership time-of-check/time-of-use gap is documented below.

## Functional authorization pipeline

1. **Application JWT → durable session.** `SDKServer.signSession` creates a random 32-byte `jti`, signs an HS256 application JWT, then persists the session before returning the token (`server/_core/sdk.ts:210-243`). Verification accepts only HS256, requires non-empty `openId`, `appId`, and pattern-valid `jti`, and rejects an application-ID mismatch (`server/_core/sdk.ts:246-279`). `verifySession` then requires an active durable row bound to the _fingerprinted jti + openId + appId_, with `revokedAt IS NULL` and unexpired `expiresAt`; persistence errors fail closed (`server/_core/application-sessions.ts:46-124`; `server/_core/sdk.ts:282-314`).

2. **Durable session → database user actor.** `authenticateRequest` takes a bearer token or accepted session cookie, calls the durable verifier, then resolves the resulting `openId` to `circles_app.users`; the first-login synchronization path upserts and re-reads the user, and an absent database user is rejected (`server/_core/sdk.ts:366-426`). Thus the normal server actor is the durable database `User`, not an input-provided numerical user ID.

3. **Actor → request context → procedures.** The Express tRPC mount uses `createContext` (`server/_core/index.ts:112-118`), which calls `sdk.authenticateRequest` and sets `ctx.user` to either the database user or `null` (`server/_core/context.ts:11-27`). `protectedProcedure` rejects a null context user; `adminProcedure` separately requires `ctx.user.role === "admin"` (`server/_core/trpc.ts:30-61`). The registered privileged system operation, `system.notifyOwner`, uses `adminProcedure` (`server/_core/systemRouter.ts:6-34`). Representative social mutations pass `ctx.user.id` as the actor and use input IDs only as targets/resources—for example role change, post creation, message send, and read receipt (`server/social-router.ts:485-619`).

4. **Database boundary.** The baseline gives the runtime connection a non-login, non-inheriting, `NOBYPASSRLS` role; every checked-out pool client runs `SET ROLE circles_app_runtime`, failing acquisition if this cannot be done (`drizzle/postgres/0000_circles_app.sql:5-12`; `server/runtime-role-pool.ts:22-83`). The baseline revokes schema/table/sequence access from `PUBLIC`, `anon`, `authenticated`, and `service_role`, granting the application tables to only `circles_app_runtime` (`drizzle/postgres/0000_circles_app.sql:261-287`).

   This is **not per-user RLS**: the application role’s policies are `USING (true) WITH CHECK (true)` (`drizzle/postgres/0000_circles_app.sql:289-333`). Therefore actor/resource isolation in the reviewed API depends on the server-side checks below; the source does not represent the RLS policy itself as an end-user authorization filter.

## Reviewed resource isolation behavior

### Viewer affinity and circle visibility

- `viewerScope` is an account-cache affinity check, not a caller-selected actor. Circle Home compares it to the context user before reads/mutations (`server/circle-home-router.ts:34-44`, `server/circle-home-router.ts:87-109`); moderation does the same and then passes `ctx.user.id` to the service (`server/moderation-router.ts:39-67`).
- The shared circle policy treats only `owner`, `moderator`, and `member` as approved. A pending request is not approved; public circles are readable by all, while private circles require an approved role (`server/social-service.ts:252-309`).
- The public directory intentionally exposes **circle teaser metadata** rather than filtering private circles out: `listCircles` and `getCircle` select circles without a privacy predicate (`server/social-service.ts:561-592`), while the returned DTO contains name, description, image, category, member count, owner ID, and privacy (`server/social-service.ts:526-558`). A pending private request remains discoverable in the unfiltered directory but is excluded from `joinedOnly` unless the role is approved (`server/social-service.ts:614-649`).
- That teaser behavior does not make private content public. Post feeds evaluate each circle candidate and exclude a private post unless the viewer has a current approved role (`server/social-service.ts:1256-1297`; equivalent paged logic at `server/social-service.ts:1367-1410`). Post/comment reads call the private-circle access guard (`server/social-service.ts:765-817`, `server/social-service.ts:2120-2139`). Member listings hide pending users from everyone except current owners/moderators (`server/social-service.ts:1796-1831`).

### Fresh social mutation authority and same-parent checks

- The social service’s protected circle mutations share a parent-circle `FOR UPDATE` lock. The stated behavior is that a membership removal which commits first causes a later protected write to re-check and fail; a write that commits first is the final action under the old authorization (`server/social-service.ts:340-367`). Membership joins/leaves, approval, removal, and role changes use this lock and reread the actor and target roles in the transaction (`server/social-service.ts:1730-1783`, `server/social-service.ts:1893-2016`).
- Creating a circle binds `ownerId` and owner membership to the authenticated actor (`server/social-service.ts:1688-1714`). Creating a circle post locks the selected parent and requires a current approved role (`server/social-service.ts:2019-2061`). Likes, saves, comments, reports, and ordinary post deletion re-run protected post/circle access within a transaction; deletion is author-or-current-circle-moderator only (`server/social-service.ts:2064-2210`, `server/social-service.ts:2250-2281`).
- Cross-parent references are scoped before use. A Circle Home pin must be a post whose `circleId` equals the locked parent circle (`server/social-service.ts:1053-1095`); moderation removal also selects the post with both its post ID and case circle ID (`server/social-service.ts:2218-2248`).
- Managed uploads are actor-owned: a supplied media URL must resolve to the actor’s recorded `socialUploads` row before attach/claim (`server/social-service.ts:1413-1466`).

### Messages and attachments

- Every message read checks current direct participation or current approved membership of the circle conversation. Circle-conversation access is based on membership, not merely an old participant row (`server/social-service.ts:2330-2384`). The message send and receipt mutations lock the conversation and, for circle conversations, use the protected circle lock before changing rows (`server/social-service.ts:2806-2874`, `server/social-service.ts:2887-2954`).
- There is database defense in depth for message authors: the constraint trigger rejects a direct-message author who is not a participant and a circle-message author who is not a current approved member (`operations/migrations/0004_circles_app_integrity.sql:79-153`).
- The only registered decrypted-media REST route is `/api/media/*`; it authenticates its requester through the same SDK but permits `null` only for deliberately public references (`server/_core/storageProxy.ts:293-300`, `server/_core/storageProxy.ts:590-594`). It validates the exact storage-key shape and authorizes an object only through an extant owning/public/profile/circle/post/message/live reference. Private circle posts and live thumbnails require current approved membership; direct-message media requires current conversation participation (`server/_core/storageProxy.ts:322-471`).

### Moderation authority

- Reporting first requires protected post access and rejects a global (non-circle) post: only circle posts create moderation reports/cases (`server/social-service.ts:2250-2281`). Consequently the reviewed moderation workspace has no global-post moderation source path.
- Each moderation list/detail/resolve call locks the exact circle and requires the **current** actor role to be owner or moderator (`server/moderation-service.ts:77-105`, `server/moderation-service.ts:210-244`). Case lookups are scoped by both `circleId` and `caseId` (`server/moderation-service.ts:189-208`), and a resolver cannot decide a case about their own post (`server/moderation-service.ts:311-388`). A removal reuses the ordinary circle-scoped post deletion helper inside the same transaction (`server/moderation-service.ts:360-368`).

### Live resources: verified controls

- Live listing withholds non-ready/expired streams from non-hosts and applies `canAccessCircle` for circle streams (`server/live-router.ts:815-863`). Hosting a circle stream requires an approved role; a host stream is bound to `ctx.user.id` (`server/live-router.ts:323-340`, `server/live-router.ts:865-917`).
- Stream lifecycle operations use a locked stream row; host ending/renewal additionally check exact host ownership and media generation (`server/live-router.ts:295-312`, `server/live-router.ts:433-543`). Viewer state is stream/user/generation scoped, and stale generations fail rather than renewing or leaving a replacement session (`server/live-router.ts:945-1015`, `server/live-router.ts:1233-1312`).
- Relay issuance requires an active participant with the presented generation and, for viewers, a join record for the current host generation (`server/live-router.ts:1178-1231`). Signal reads filter by `toId == ctx.user.id` and current recipient generation; writes derive `fromId` from `ctx.user.id`, require active sender/recipient generations, and only allow the host↔active-viewer protocol directions (`server/live-router.ts:1314-1509`).

## Confirmed source gap: live circle-membership TOCTOU

**LIVE-TOCTOU-01 — confirmed in the reviewed source.** Circle membership is checked before several live transactions and is not rechecked under the same parent-circle lock used by membership revocation.

The clearest instance is `live.create`: `assertApprovedCircleHost(ctx.user.id, circleId)` performs a standalone membership read (`server/live-router.ts:323-339`, called at `server/live-router.ts:882-883`), then the following transaction locks only host-lease/stream state and inserts the stream without locking the circle or rereading membership (`server/live-router.ts:885-917`). In contrast, membership removal locks the parent circle (`server/social-service.ts:1943-1969`). A member can therefore pass the preflight check, be removed before the live transaction commits, and still create a circle stream.

The problem can persist after the race: the host heartbeat path authorizes by `stream.hostId` and generation before lease renewal, without a current circle-role recheck (`server/live-router.ts:945-973`; renewal helper at `server/live-router.ts:480-543`). Thus the stale host can keep the stream lease alive and mark it ready. The same placement pattern is visible for join, leave, signal, and live-chat mutations: `assertCircleAccess` is called before the transaction/stream lock (`server/live-router.ts:1017-1033`, `server/live-router.ts:1233-1242`, `server/live-router.ts:1398-1406`, `server/live-router.ts:1535-1546`). The in-transaction participant helper explicitly says circle access is checked only at the route boundary (`server/live-router.ts:604-623`).

**Protection method required for strict revocation semantics:** in each relevant live write transaction, lock the parent circle with the same serialization boundary as membership mutation and reread the actor’s approved membership before creating, renewing, joining, signaling, or writing chat. Host heartbeat needs the same current-membership decision (while still allowing the host to end a stream). This is a source finding, not a claim that a race was exercised against a running service.

## Limitations

- No production API, database, credentials, browser session, migrations, tests, service changes, or Git changes were used. Source-level evidence does not prove deployed grants, migration application, or runtime race behavior.
- This review does not prove any email-token, email-provider, provider-link, or candidate-WIP behavior. Those files/flows are outside the pinned accepted baseline and were not inferred from it.
- No claim is made that every router, service function, or non-tRPC HTTP route has been exhaustively reviewed. The finding and confirmations are limited to the focused paths and files cited above.

## Candidate and coordination boundary

The ordinary email-auth candidate remains unfinished and is not part of this accepted source. See [ordinary email authentication status](ordinary-email-auth-status.md) for exact candidate DDL and local PG17/HTTP evidence, including its mocked-provider and actor-adapter limits. The live-membership race is a source-level review finding, not a reproduced production incident or an applied fix. Initial detailed follow-up messages were rejected by the task API; a later summary was delivered and the app task acknowledged the finding at 12:14 UTC as review-only scope outside its auth candidate. No repair or live change is claimed.
