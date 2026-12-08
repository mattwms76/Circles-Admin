**Author:** Grok.

# Read-only parity audit: `circles_app.socialUploads`

**Scope.** This audit covers only `circles_app.socialUploads` and the directly related mobile upload ownership/claim paths. It is metadata/source review only; no Supabase query, credential access, service start, implementation change, or production mutation was performed.

## Actual schema and semantics

`socialUploads` has eight fields:

- `id integer` identity primary key.
- `userId integer NOT NULL`, foreign key to `circles_app.users(id)` with `ON DELETE CASCADE`; this is the owning mobile account.
- `storageKey varchar(1024) NOT NULL`, unique; the managed object-store key.
- `url varchar(2048) NOT NULL`; the canonical managed media URL corresponding to the key.
- `mimeType varchar(128) NOT NULL`; the server-recorded MIME type.
- `bytes integer NOT NULL`; original plaintext upload byte count (the stored object is encrypted and has framing overhead).
- `createdAt timestamptz NOT NULL DEFAULT now()`.
- `claimedAt timestamptz NULL`; null means the upload has not yet been committed by an owning social mutation, and non-null means it has been claimed/referenced.

There is no enum on this table. The snapshot shows RLS enabled but not forced, with the runtime role granted an `ALL` policy (`runtime_social_uploads_policy`, unrestricted `true` predicates); therefore this table is not an admin authorization boundary by itself. The authoritative constraints are the primary key, the `userId` cascade foreign key, and unique `storageKey`; there is no database check enforcing positive `bytes`, MIME allowlisting, URL/key correspondence, owner path binding, or claim/reference consistency.

## Mobile source of truth and invariants

`circles-source/drizzle/schema.ts` matches the above shape. `server/social-router.ts` exposes only account-scoped `protectedProcedure` operations: `upload` validates base64, caps payloads at 20 MB, allowlists JPEG/PNG/WEBP/MP4, checks magic bytes, encrypts the upload, creates a key under `social-encrypted/{ctx.user.id}/...`, writes storage, then calls `recordUpload(ctx.user.id, ...)`. `discardUpload` accepts a canonical managed URL and calls `discardUnusedUpload(ctx.user.id, url)`.

`server/social-service.ts` preserves the important invariants:

- `assertMediaOwnership` requires the current authenticated `userId`, exact managed key, and exact recorded URL; foreign or mismatched uploads fail closed.
- `claimMediaOwnership` marks `claimedAt` only after the referencing social write succeeds.
- Profile avatar/cover, circle image, post media, message media, and stream thumbnail paths re-check ownership; circle covers additionally require recorded MIME JPEG/PNG/WEBP.
- `discardUnusedUpload` locks the exact owner row, rejects missing/mismatched URLs, rejects already-claimed uploads, checks all directly relevant reference columns (profile avatar/cover, circle image, post media, message media, stream thumbnail), and deletes only the caller-owned unclaimed ledger row. It intentionally does not delete the physical object; storage deletion is a separate capability.
- `recordUpload` derives and verifies the canonical URL from the key before inserting. The service currently does not itself repeat the 20 MB/MIME checks because the router performs them; any future non-router caller must not bypass that contract.

## Current admin parity gaps

- Admin shared DTOs have no `AdminSocialUpload` type, no uploads collection in `AdminSnapshot`, and no upload-specific `AdminAction`.
- `service.ts` has no `socialUploads` query, aggregate, orphan/reference status, or privacy-redacted media metadata projection. Existing post queries expose post media only, and private-circle media is blanked; that does not provide an upload-ledger contract.
- `store.ts`, `validation.ts`, and `Operations.tsx` contain no upload-specific query, validation, page, detail view, or action. `maxUploadMb` in platform settings is not an inventory or enforcement contract for existing upload rows.
- Existing admin desired-state actions (`user.status`, `post.status`, etc.) do not touch this source table. Adding a generic CRUD route would bypass mobile ownership/claim/reference invariants and is not safe.
- The current mobile source has no platform-admin/operator procedure for enumerating or deleting upload rows. This is an intentional seam to preserve rather than fill with direct SQL from the console.

## Safe admin contract

**Read.** Prefer a bounded, read-only, privacy-minimized inventory/health projection rather than raw rows. Safe fields are: `id` (or a non-sensitive opaque identifier), `userId` only when the operator has a narrowly justified account-support case, `mimeType` normalized to the allowlisted class, `bytes`, `createdAt`, `claimedAt`/derived `claimState` (`unclaimed`/`claimed`), and a derived `referenceState` (`referenced`, `unreferenced`, `unknown`) computed by a server-side domain query. Counts by MIME class, age bucket, claim state, and total bytes are preferable for analyst dashboards. Results must be paginated and bounded.

Do **not** display or export `url` or `storageKey` in ordinary admin UI. They are bearer-like object identifiers and reveal storage topology/account path information. Do not expose upload bytes, decrypted media, encryption material, or private account activity. `userId` and exact timestamps should be redacted from analyst/ordinary aggregate views; owner/admin may receive tightly scoped account-support metadata only with an audited reason and account scope.

**Roles.** Owner and admin may read bounded operational metadata/aggregates; moderator should receive only upload metadata attached to an already authorized moderation target (for example, media type and byte count on a reported post), not a global upload inventory; analyst should receive aggregates and non-identifying health counts only. No role should receive raw storage locators by default.

**Writes.** No direct admin INSERT/UPDATE/DELETE grant on `circles_app.socialUploads`. There is no safe generic edit: changing `userId`, `storageKey`, `url`, `mimeType`, `bytes`, or `claimedAt` can create account takeover, cross-account attachment, privacy leakage, broken media retrieval, or false claim state. A future owner/admin cleanup action may be a restricted named mobile operation such as `purgeUnreferencedSocialUpload`, implemented in the mobile source with transaction/lock, exact key or opaque ID binding, current reference recheck, age/grace-period policy, audit reason, and separate authorized object-store deletion; it must not be an overlay desired state or an arbitrary row delete. Claimed rows must never be manually unclaimed or deleted by console action.

## Risks and ownership protections

The table’s cascade on user deletion is irreversible for ledger metadata, while physical object deletion is separate and may leave orphaned encrypted objects. Deleting an unclaimed row removes the application authorization path but does not by itself remove the object. Exposing URL/key can enable unauthorized retrieval attempts and leaks account-scoped storage naming. MIME and byte values are useful for abuse/cost analysis but must be treated as untrusted metadata absent domain validation. Account-specific upload history can reveal private behavior, so support views must be exact-account and purpose-limited, never broad cross-account browsing.

## Recommended implementation seam

If parity is required, add a read-only mobile-source-derived named report/service (or a narrowly scoped admin adapter) that returns only bounded aggregate and redacted metadata, with role checks at the transaction/request boundary and no source writes. For cleanup, extend the mobile service—not the admin store—with a separately authorized, audited, reference-aware operation and explicit object-store deletion capability. Add admin DTO/UI only after that contract exists. Do not add broad CRUD grants or infer ownership from caller-supplied IDs.
