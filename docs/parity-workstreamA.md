**Author:** Grok.

# Workstream A — Admin Contract, Readiness, and UI Normalization

**Date:** 2026-10-27  
**App comparison source:** read-only `circles-full-parity-2026-10-27/app` at `8b0197e56c5457e8853559d2f23f689da270c540` / tree `code85a`  
**Scope:** Approved Workstream A only. No production database, provider, account, source-app, migration, native SQL, rehearsal, service, Git, or deployment action was performed.

## Implemented bounded changes

### Private runtime read-boundary readiness (`PRIV-READINESS-001`)

`server/admin/parity-capabilities.ts` now treats these direct runtime grants as a deterministic **Private read boundary** readiness issue:

- any table or column `SELECT` on `conversations`, `conversationParticipants`, `activityPreferences`, or `activityCirclePreferences`;
- a table `SELECT`, or any column except `kind`/`readAt`, on `activityItems`;
- a table `SELECT`, or any column except `mimeType`/`bytes`/`claimedAt`, on `socialUploads`.

The executor contract was intentionally not broadened or reduced: its reviewed internal preference/mute checks and activity behavior remain distinct from the runtime read contract. `sourceParityStatus` now classifies these issues as **read blocking**, so `ready` becomes false and `loadDataPage` rejects before any page projection or aggregate query runs. Other native capability issues remain source-write readiness issues rather than implicitly changing read readiness.

The sealed executor privilege allowlist also now matches the settled native missing-lease force-end dependency: `activeHostLeases` permits only column `INSERT(hostId)` and `UPDATE(hostId, streamId, lastHeartbeatAt)` for the executor. A table-level insert or an unapproved column insert still fails capability readiness. This does not add runtime source DML or alter source-RLS expectations.

### Profile correction ingress (`PROFILE-ADM-001`, HTTP/UI portion)

The admin server and Data Workspace now mirror the app router at the ingress boundary:

- apply JavaScript `String.prototype.trim()`;
- validate `name` at 1–120 UTF-16 code units and `bio` at 0–2,000 UTF-16 code units using `String.length`;
- validate the **raw trimmed** handle at 2–48 UTF-16 code units using the existing optional-leading-`@`, ASCII-only expression; then strip `@` and lowercase;
- retain blank bio, the existing public-field allowlist, `profiles.userId` targeting, and protected-target behavior.

The UI controls use source-sized 120/2,000 `maxLength` values and the same UTF-16 validation. The server regression includes NBSP/BOM trimming, a 60-emoji name and 1,000-emoji bio success, plus 61/1,001 failure before a native invocation.

### Optional native moderation note (`MOD-NOTE-OPTIONALITY`, server/UI portion)

Only `moderation.resolve` now accepts a trimmed optional note from empty through 500 Unicode code points. Whitespace normalizes to `""` before the action digest is built, which preserves normalized idempotency semantics. The existing five-to-500-code-point rule remains in force for profile, Circle, membership, and stream actions.

The Data Workspace has a local moderation confirmation flow with an optional resolution-note field and a 500-code-point canonical validation/error message. It does not modify the shared generic confirmation component or relax audit-reason requirements for unrelated actions.

### Saved views and data readiness (`A-CONT-001`)

Saved-view validation still applies the original type and 128-code-point check to raw `q`, then persists the effective query:

- searchable tables persist `q.trim()`;
- aggregate tables persist `""`.

The Data Workspace separately normalizes saved-load request and request-key input so locally retained legacy whitespace cannot send a different query or hide a response. Saved requests wait while the live source schema status is loading; they dispatch only after the current live status is ready. An error or unready status rejects the saved load without an API data request. Existing account/mode/role/view-context cancellation and server-side role/scope revalidation remain intact; a loaded notice still appears only after the returned page is current.

### Parent-owned parity panel integration

`DataWorkspace` mounts the parent-owned `AppParityPanel` directly above schema drift using the supplied 84-row mapping artifact and `appParitySummary(mappings as AppCapabilityMapping[], schema)`. Its full-coverage display is separate from structural source-readiness gating: selected-schema read readiness stays controlled by the existing `schema.source === "live" && schema.ready` contract.

## Focused verification run

Only the following focused credential-free unit/DOM tests were run:

```text
pnpm exec vitest run \
  server/admin/parity-capabilities.test.ts \
  server/admin/parity-service.test.ts \
  server/admin/saved-view-normalization.test.ts \
  server/admin/saved-view-integration.test.ts
```

Result: **4 files passed, 34 tests passed**.

The tests specifically cover private table/column grant drift, permitted aggregate input columns, no data projection after private-read readiness failure, UTF-16/BOM/NBSP profile normalization, optional blank moderation/replay digest behavior, continued rejection of blank unrelated notes, saved searchable/aggregate query normalization, saved-load success ordering, readiness suppression, and account/mode/role race cancellation.

The capability fixture also positively accepts the exact executor-only `activeHostLeases` column grants and negatively rejects a missing `hostId` INSERT or UPDATE permission, table-level INSERT, and an unapproved `streamId` INSERT.

Prettier was run only on the Workstream A implementation and focused test files.

## Cross-workstream SQL/native handoff contracts

The SQL/native worker owns the defensive source routine changes. This workstream expects the following exact contracts to remain aligned before any native readiness claim:

1. **Profile SQL defense:** `native_profile_correct` must reject values that app `social.updateProfile` would reject, including the UTF-16 120/2,000 boundaries and ECMAScript-trimmable wrappers. It must preserve the existing public-only update allowlist and protected targets.
2. **Moderation native audit exception:** `native_moderation_resolve` must permit `note = ''` for its source action and the audit path must permit the blank note **only** for `moderation.resolve`; all unrelated native actions retain their minimum-five-character audit rule.
3. **No access expansion:** executor-only activity preference/mute checks remain internal, while runtime direct SELECT grants remain restricted to the approved non-identifying aggregate inputs.

## Remaining limits

- This is source-only, fixture/mock/DOM evidence and is **not live certified**.
- No SQL installation, migration application, native SQL rehearsal, runtime grant inspection, provider/session validation, account provisioning, production activation, deployment, or publication occurred.
- The app source is read-only and unchanged.
- No consumer identity, conversation, receipt, preference, upload provenance, consumer session, generic source CRUD, impersonation, or global moderation capability was added.
