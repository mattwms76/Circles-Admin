/**
 * Richer private-scope discovery without leaking private metadata.
 *
 * Operators often only have an exact numeric ID from another authorized context.
 * This helper confirms whether that ID is a circle/post/stream the operator may
 * open. Inaccessible private rows are indistinguishable from missing ones, so a
 * guessed ID cannot enumerate private memberships. Public rows may be confirmed.
 */
import type { AdminIdentity, AdminTransactionalPool } from "./types";
import { AdminServiceError } from "./service";
import {
  withScopedReadAuthority,
  type ScopedReadResource,
} from "./scoped-read-authority";

export type ScopeKind = "circleId" | "postId" | "streamId";

export type ScopeDiscoveryResult = {
  kind: ScopeKind;
  id: number;
  /** True when a row exists AND the operator may learn that it exists. */
  exists: boolean;
  /** True when the ordinary exact-scope page load would succeed for this operator. */
  accessible: boolean;
  /**
   * Only present when exists is true. Never accompanied by name, description,
   * member lists or post text.
   */
  privacy?: "public" | "private" | "unknown";
};

function parsePositiveId(raw: unknown): number {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === "string" && /^\d{1,12}$/.test(raw.trim())) {
    const value = Number(raw.trim());
    if (Number.isInteger(value) && value > 0) return value;
  }
  throw new AdminServiceError(400, "Enter an exact positive source ID");
}

function parseKind(raw: unknown): ScopeKind {
  if (raw === "circleId" || raw === "postId" || raw === "streamId") return raw;
  throw new AdminServiceError(400, "Unsupported scope kind");
}

function resourceFor(kind: ScopeKind): ScopedReadResource {
  if (kind === "circleId") return "circle";
  if (kind === "postId") return "post";
  return "stream";
}

const opaqueMiss = (kind: ScopeKind, id: number): ScopeDiscoveryResult => ({
  kind,
  id,
  exists: false,
  accessible: false,
});

/**
 * Confirms an exact scope ID. Search-by-name for private rows is intentionally
 * unsupported — that would leak membership existence through the directory.
 */
export async function discoverExactScope(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  appId: string,
  raw: unknown
): Promise<ScopeDiscoveryResult> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new AdminServiceError(400, "Invalid scope discovery request");
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !["kind", "id"].includes(key)))
    throw new AdminServiceError(400, "Invalid scope discovery request");

  const kind = parseKind(body.kind);
  const id = parsePositiveId(body.id);
  const client = await pool.connect();
  let gatedPrivacy: "private" | "unknown" | undefined;
  try {
    const found = await client.query<{ privacy: string | null }>(
      scopePrivacySql(kind),
      [id]
    );
    if (!found.rowCount) return opaqueMiss(kind, id);
    const privacyRaw = found.rows[0]?.privacy;
    // Only a confirmed public parent is visible without scoped authority.
    // A missing circle (null privacy) or any other value must not prove the
    // post or stream exists to an operator who cannot open it.
    if (privacyRaw === "public") {
      return { kind, id, exists: true, accessible: true, privacy: "public" };
    }
    gatedPrivacy = privacyRaw === "private" ? "private" : "unknown";
  } finally {
    client.release();
  }
  if (!gatedPrivacy) return opaqueMiss(kind, id);

  try {
    await withScopedReadAuthority(
      pool,
      actor,
      appId,
      {
        resource: resourceFor(kind),
        resourceId: id,
        requirement: "content",
      },
      async () => true
    );
    return {
      kind,
      id,
      exists: true,
      accessible: true,
      privacy: gatedPrivacy,
    };
  } catch (error) {
    // A denied read looks like a missing id. An outage or a bad request does not.
    if (error instanceof AdminServiceError && error.status === 403) {
      return opaqueMiss(kind, id);
    }
    throw error;
  }
}

function scopePrivacySql(kind: ScopeKind): string {
  if (kind === "circleId") {
    return `SELECT privacy::text AS privacy
              FROM circles_app.circles
             WHERE id = $1
             LIMIT 1`;
  }
  if (kind === "postId") {
    return `SELECT c.privacy::text AS privacy
              FROM circles_app.posts p
              LEFT JOIN circles_app.circles c ON c.id = p."circleId"
             WHERE p.id = $1
             LIMIT 1`;
  }
  return `SELECT c.privacy::text AS privacy
            FROM circles_app.streams s
            LEFT JOIN circles_app.circles c ON c.id = s."circleId"
           WHERE s.id = $1
           LIMIT 1`;
}
