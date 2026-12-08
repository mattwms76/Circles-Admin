**Author:** Grok.

# Workstream B — source-native semantic parity

**Scope:** authored native SQL and its disposable rehearsal only. This workstream implements the source-native portions of `PROFILE-ADM-001`, `MOD-NOTE-OPTIONALITY`, `F-CIR-001`, and `LIVE-SEM-001` against the pinned Circles app source `8b0197e56c5457e8853559d2f23f689da270c540` / code baseline `85a84a8`.

## Owned source changes

| Artifact                                      | Change                                                                                                                                                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integration/circles-admin-parity-grants.sql` | Authored native SQL only: profile defensive normalization/limits, moderation optional-note semantics, scoped Home foreign-pin suppression, and force-end lease-first serialization.                              |
| `scripts/rehearse-parity.ts`                  | Disposable synthetic-fixture assertions for these native behaviors. Legacy source-snapshot assertions were removed because the operations-retirement workstream owns the snapshot’s control-plane-only contract. |
| `docs/parity-workstreamB.md`                  | This contract and handoff.                                                                                                                                                                                       |

`integration/circles-admin-security-install.sql` is generated and intentionally **not edited** here. `docs/supabase-security-bundle.json` is likewise left unchanged until the parent runs the documented bundle builder.

## Exact expected authored SQL behavior

### PROFILE-ADM-001 — direct native profile defense

`native_profile_correct` applies the ECMAScript `String.prototype.trim()` character set inline, rather than using PostgreSQL’s default `btrim` character set. The inline set is:

- U+0009–U+000D;
- U+0020, U+00A0, U+1680;
- U+2000–U+200A;
- U+2028, U+2029, U+202F, U+205F, U+3000; and
- U+FEFF.

It enforces the source contract after that trim:

- `name`: 1–120 JavaScript UTF-16 code units;
- raw `handle`: 2–48 units, ASCII-only, with an optional single leading `@`;
- `bio`: 0–2,000 JavaScript UTF-16 code units.

PostgreSQL counts `text` in Unicode code points, so the function sums one UTF-16 unit per code point plus one additional unit for every astral code point (`ascii(substr(...)) > 65535`). This is inline within the existing function; no executor-owned helper or callable was added to the sealed contract.

The raw handle is checked before `@` stripping, then leading `@` is removed and the ASCII handle is lowercased. This preserves the existing `profiles.userId` target, source `lower(handle)` conflict behavior, protected target checks, field allowlist (`name`, `handle`, `bio`, `updatedAt`), and audit/replay sequence. It does not grant media, onboarding, identity, or generic source CRUD access.

### MOD-NOTE-OPTIONALITY — source-valid final notes

`native_moderation_resolve` now normalizes the decision note with the source’s ECMAScript trim semantics and accepts an empty normalized note through 500 Unicode code points. It compares and persists that normalized note, retaining the existing self-review-before-replay order, exact-circle membership authorization, immutable final decision behavior, same-circle deletion predicate, source FK cleanup, and audit call.

`native_append_audit` permits a blank note only when `p_action = 'moderation.resolve'`. All other native actions retain their current 5–500 code-point audit-note requirement. `circles_admin.audit.note` is already `NOT NULL` and has no minimum-length `CHECK`; an empty string is therefore a valid, non-null moderation audit note without DDL.

### F-CIR-001 — scoped Home foreign-pin suppression

`native_circle_home_read` continues to expose only Home fields for a current exact-circle owner/moderator. Its `pinnedPostId` is now emitted only when a row exists in `circles_app.posts` with both:

```sql
p.id = c."pinnedPostId"
AND p."circleId" = c.id
```

A null pin or FK-valid foreign/corrupt pin returns JSON `null`. The routine selects no post content and adds no broad post or circle read grant.

### LIVE-SEM-001 — lease-first force-end serialization

`native_stream_force_end` now resolves the source stream host, then executes the consumer-equivalent lease creation/locking sequence **before** locking the stream:

```sql
INSERT INTO circles_app."activeHostLeases" ("hostId") VALUES (v_host_id)
ON CONFLICT ("hostId") DO UPDATE SET "hostId" = EXCLUDED."hostId";

PERFORM 1
FROM circles_app."activeHostLeases"
WHERE "hostId" = v_host_id
FOR UPDATE;
```

The sealed executor receives only the extra dependency privileges needed for that exact sequence: `INSERT ("hostId")` and `UPDATE ("hostId")`, alongside its existing selected lease fields. It retains no broad table update, source runtime write, signal payload read, or `liveViewers` privilege/mutation.

After the lease lock, the function preserves the existing stream host recheck, source-platform-admin authority, `live` to `ended` transition, payload-blind stream signal deletion, and conditional release only where the lease still names the force-ended stream. A lease pointing at a replacement stream is not cleared. `liveViewers` remains untouched.

## Disposable focused rehearsal coverage

`scripts/rehearse-parity.ts` uses only the Unix-socket synthetic fixture launched by `scripts/rehearse-admin.sh`. The added assertions are designed to prove the authored-native boundary directly or through the named action path once all workstreams settle:

1. **Profile direct SQL:** every ECMAScript trim character, including NBSP and BOM; `" @A "` normalization; blank bio; 60/61 astral name and 1,000/1,001 astral bio boundaries; invalid `@@a`, non-ASCII, too-short, and too-long raw handles.
2. **Circle Home scoped read:** a selected Circle A with an FK-valid pin to Circle B’s post returns `pinnedPostId: null`; a same-circle pin remains visible.
3. **Moderation:** blank trimmed keep and remove notes persist as `''`; keep retains the source post; remove deletes only the same-circle post and its dependent comment while retaining final case/action history. Changed final notes, self review, foreign-circle case IDs, and a 501-code-point direct native note are denied.
4. **Live:** matching-lease release and signal purge, absent-lease row creation followed by safe release, replacement-lease preservation, unchanged `liveViewers`, missing-target/non-platform-admin/analyst denials, request replay behavior, and concurrent consumer-equivalent lease creation/heartbeat ordering against force-end.

The script deliberately no longer asserts source-derived legacy snapshot rows. The operations-retirement workstream owns any control-plane-only snapshot assertion after its source changes settle.

## Pending parent-owned verification

No database, service, provider, account, production environment, generated bundle, or restart was touched in this workstream. Do not interpret the source/rehearsal changes as installation or activation evidence.

After the API and other parity workstreams settle, the parent should:

1. Review this authored SQL with the generated installer diff.
2. Regenerate rather than hand-edit the bundle and its manifest:

   ```bash
   python3 scripts/build-security-bundle.py
   ```

3. Run the parent-owned disposable PostgreSQL checks against the clean generated bundle and the dirty-role sealing scenario using the existing no-TCP fixture process. The expected orchestration entrypoint is `scripts/rehearse-admin.sh`; the parent should choose the approved PostgreSQL 16/17 fixture environment and run only after concurrent API work is stable.
4. Confirm native function signatures/ownership/grants remain the existing sealed list, including no new executor-owned helper and no unexpected callable.
5. Record actual results separately. Passing local fixture rehearsals would still not prove live SQL installation, source readiness, provider/MFA configuration, real account authorization, browser/native behavior, or production lifecycle behavior.
