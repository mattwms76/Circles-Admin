import type { AdminOperator, AdminRole, AuditEntry } from "@shared/admin";
import { ENV } from "../_core/env";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";

const MAX_PAGE = 100_000;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 50;
const MAX_QUERY_LENGTH = 128;
const ADMIN_ROLES: readonly AdminRole[] = [
  "owner",
  "admin",
  "moderator",
  "analyst",
];

type ControlPageQuery = {
  page: number;
  pageSize: number;
  q: string;
  role?: AdminRole;
};

export type AdminControlPage<T> = {
  items: T[];
  page: number;
  pageSize: number;
  hasNext: boolean;
};

type CurrentControlOperator = {
  role: AdminRole;
};

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function date(value: unknown): string {
  const parsed =
    value instanceof Date
      ? value
      : new Date(typeof value === "string" ? value : 0);
  return Number.isNaN(parsed.getTime())
    ? new Date(0).toISOString()
    : parsed.toISOString();
}

function pageInteger(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
  fallback: number
): number {
  if (value === undefined) return fallback;
  if (
    typeof value !== "string" ||
    !/^[0-9]+$/.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < minimum ||
    Number(value) > maximum
  ) {
    throw new AdminServiceError(400, `${field} is out of range`);
  }
  return Number(value);
}

function searchQuery(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value !== "string")
    throw new AdminServiceError(400, "Search query must be plain text");
  const normalized = value.trim();
  if (Array.from(normalized).length > MAX_QUERY_LENGTH) {
    throw new AdminServiceError(400, "Search query is too long");
  }
  return normalized;
}

function roleFilter(value: unknown): AdminRole | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !ADMIN_ROLES.includes(value as AdminRole)) {
    throw new AdminServiceError(400, "Role filter is invalid");
  }
  return value as AdminRole;
}

function parsePageQuery(value: unknown): ControlPageQuery {
  const query =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  if (
    Object.keys(query).some(
      key => !["page", "pageSize", "q", "role"].includes(key)
    )
  ) {
    throw new AdminServiceError(400, "Unexpected page query parameter");
  }
  return {
    page: pageInteger(query.page, "page", 1, MAX_PAGE, 1),
    pageSize: pageInteger(
      query.pageSize,
      "pageSize",
      1,
      MAX_PAGE_SIZE,
      DEFAULT_PAGE_SIZE
    ),
    q: searchQuery(query.q),
    role: roleFilter(query.role),
  };
}

export function escapeLike(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

async function rows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[]
): Promise<Row[]> {
  return (await client.query(sql, values)).rows;
}

/**
 * Authentication middleware validates the signed application session. This
 * authoritative database recheck makes stale/revoked durable sessions and
 * role changes fail closed at these independently paginated reader boundaries.
 */
async function requireCurrentControlOperator(
  client: AdminQueryClient,
  actor: AdminIdentity,
  appId: string
): Promise<CurrentControlOperator> {
  const current = await rows(
    client,
    `SELECT o.role
       FROM circles_admin.operators o
       JOIN circles_admin.sessions s ON s.operator_id = o.id
      WHERE o.id = $1::uuid
        AND o.open_id = $2
        AND s.fingerprint = $3
        AND s.app_id = $4
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND o.status = 'active'
      LIMIT 1
      -- Shared, not exclusive: this is a read-only authorization projection and
      -- many operators read the control pages at once.
      FOR SHARE OF o, s`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint, appId]
  );
  const role = text(current[0]?.role);
  if (!ADMIN_ROLES.includes(role as AdminRole)) {
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  }
  return { role: role as AdminRole };
}

function controlPageApplicationId(): string {
  const appId = ENV.appId;
  if (!appId)
    throw new AdminServiceError(
      503,
      "Administrative control page is unavailable"
    );
  return appId;
}

/**
 * Authorize and project through one client after operator-first/session-second
 * row locks. READ COMMITTED makes a writer that commits while authorization is
 * waiting visible to the fresh check; a writer that waits is serialized after
 * the projection. Callers must use this client rather than the pool.
 */
async function withCurrentControlProjection<T>(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  work: (
    client: AdminQueryClient,
    current: CurrentControlOperator
  ) => Promise<T>
): Promise<T> {
  const appId = controlPageApplicationId();
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SET LOCAL statement_timeout = '8s'");
    await client.query("SET LOCAL lock_timeout = '8s'");
    const current = await requireCurrentControlOperator(client, actor, appId);
    const result = await work(client, current);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function pageOffset(page: number, pageSize: number): number {
  // Both inputs are range checked before multiplication. The resulting offset
  // remains below ten million, so PostgreSQL integer offsets cannot overflow.
  return (page - 1) * pageSize;
}

function teamItem(row: Row): AdminOperator {
  return {
    id: text(row.id),
    name: text(row.name),
    email: text(row.email),
    openId: text(row.open_id),
    role: text(row.role) as AdminRole,
    status: row.status === "active" ? "active" : "revoked",
    lastActiveAt: date(row.last_active_at),
  };
}

/**
 * Source tables an audit target kind can name, with the column type of their id.
 * Only kinds with a real console surface are listed; the rest report no
 * existence either way.
 */
const AUDIT_TARGET_TABLES: Record<
  string,
  { table: string; cast: "integer" | "uuid" }
> = {
  user: { table: "circles_app.users", cast: "integer" },
  circle: { table: "circles_app.circles", cast: "integer" },
  post: { table: "circles_app.posts", cast: "integer" },
  report: { table: "circles_app.reports", cast: "integer" },
  stream: { table: "circles_app.streams", cast: "integer" },
  moderation_case: {
    table: 'circles_app."moderationCases"',
    cast: "integer",
  },
  operator: { table: "circles_admin.operators", cast: "uuid" },
};

/**
 * An audit row outlives its target: the record it names may have been deleted
 * since. This resolves, for one page of rows, which targets still exist, so the
 * console can say "deleted" instead of rendering a link that dead-ends.
 *
 * One query per kind present on the page (at most a handful), not per row.
 */
async function auditTargetExistence(
  client: AdminQueryClient,
  entries: AuditEntry[]
): Promise<Map<string, boolean>> {
  const byKind = new Map<string, { ids: string[] }>();
  for (const entry of entries) {
    if (!AUDIT_TARGET_TABLES[entry.target] || !entry.targetId) continue;
    const bucket = byKind.get(entry.target) ?? { ids: [] };
    bucket.ids.push(entry.targetId);
    byKind.set(entry.target, bucket);
  }

  const found = new Map<string, boolean>();
  for (const [kind, { ids }] of byKind) {
    const target = AUDIT_TARGET_TABLES[kind]!;
    // Ids arrive as strings from a varchar column; a non-numeric id for an
    // integer key simply matches nothing rather than failing the page.
    const cast = target.cast;
    const present = await rows(
      client,
      `SELECT id::text AS id FROM ${target.table} WHERE id::text = ANY($1::text[])`,
      [ids]
    );
    const existing = new Set(present.map(row => text(row.id)));
    for (const id of ids) found.set(`${kind}:${id}`, existing.has(id));
    void cast;
  }
  return found;
}

function auditItem(row: Row): AuditEntry {
  return {
    id: text(row.id),
    actor: text(row.actor_name),
    actorRole: text(row.actor_role) as AdminRole,
    action: text(row.action),
    target: text(row.target_kind),
    targetId: text(row.target_id),
    note: text(row.note),
    createdAt: date(row.created_at),
  };
}

export async function loadTeamControlPage(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawQuery: unknown
): Promise<AdminControlPage<AdminOperator>> {
  const query = parsePageQuery(rawQuery);
  return withCurrentControlProjection(pool, actor, async (client, current) => {
    if (current.role !== "owner" && current.role !== "admin") {
      throw new AdminServiceError(
        403,
        "Admin team access is restricted to owners and admins"
      );
    }

    const items = await rows(
      client,
      `SELECT o.id::text, o.name, o.email, o.open_id, o.role, o.status, o.last_active_at
         FROM circles_admin.operators o
        WHERE ($1::text IS NULL OR o.role = $1)
          AND ($2::text IS NULL OR (
            o.name ILIKE $2 ESCAPE '\\'
            OR o.email ILIKE $2 ESCAPE '\\'
            OR o.open_id ILIKE $2 ESCAPE '\\'
          ))
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT $3 OFFSET $4`,
      [
        query.role ?? null,
        query.q ? escapeLike(query.q) : null,
        query.pageSize + 1,
        pageOffset(query.page, query.pageSize),
      ]
    );
    return {
      items: items.slice(0, query.pageSize).map(teamItem),
      page: query.page,
      pageSize: query.pageSize,
      hasNext: items.length > query.pageSize,
    };
  });
}

export async function loadAuditControlPage(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawQuery: unknown
): Promise<AdminControlPage<AuditEntry>> {
  const query = parsePageQuery(rawQuery);
  return withCurrentControlProjection(pool, actor, async (client, current) => {
    if (current.role === "analyst") {
      throw new AdminServiceError(
        403,
        "Audit log access is not available to analysts"
      );
    }
    const summaryOnly = current.role === "moderator";
    const queryPattern = query.q ? escapeLike(query.q) : null;
    const searchableColumns = summaryOnly
      ? `a.actor_role ILIKE $2 ESCAPE '\\'
            OR a.action ILIKE $2 ESCAPE '\\'
            OR a.target_kind ILIKE $2 ESCAPE '\\'`
      : `a.actor_name ILIKE $2 ESCAPE '\\'
            OR a.action ILIKE $2 ESCAPE '\\'
            OR a.target_kind ILIKE $2 ESCAPE '\\'
            OR a.target_id ILIKE $2 ESCAPE '\\'
            OR a.note ILIKE $2 ESCAPE '\\'`;
    const items = await rows(
      client,
      `SELECT a.id::text,
          ${summaryOnly ? "''::text" : "a.actor_name"} AS actor_name,
          a.actor_role,
          a.action,
          a.target_kind,
          ${summaryOnly ? "''::text" : "a.target_id"} AS target_id,
          ${summaryOnly ? "'Audit details are redacted'::text" : "a.note"} AS note,
          a.created_at
         FROM circles_admin.audit a
        WHERE ($1::text IS NULL OR a.actor_role = $1)
          AND ($2::text IS NULL OR (${searchableColumns}))
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $3 OFFSET $4`,
      [
        query.role ?? null,
        queryPattern,
        query.pageSize + 1,
        pageOffset(query.page, query.pageSize),
      ]
    );
    const page = items.slice(0, query.pageSize).map(auditItem);
    // Moderators receive redacted rows with no target id, so nothing to resolve.
    const existence = summaryOnly
      ? new Map<string, boolean>()
      : await auditTargetExistence(client, page);
    return {
      items: page.map(entry => {
        const known = existence.get(`${entry.target}:${entry.targetId}`);
        return known === undefined ? entry : { ...entry, targetExists: known };
      }),
      page: query.page,
      pageSize: query.pageSize,
      hasNext: items.length > query.pageSize,
    };
  });
}

/**
 * The audit trail for one record.
 *
 * An operator deciding a case needs what already happened to it: earlier review
 * decisions, who touched it, whether the subject was suspended. That context is
 * already in the audit table; it was simply never shown next to the record.
 *
 * The same role rules as the audit log apply, because this is the same data:
 * analysts see nothing, and moderators get the redacted projection (no actor
 * name, no note) rather than the full row.
 */
export async function loadRecordHistory(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawInput: unknown
): Promise<AuditEntry[]> {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput))
    throw new AdminServiceError(400, "Invalid history request");
  const input = rawInput as Record<string, unknown>;
  if (Object.keys(input).some(key => key !== "kind" && key !== "id"))
    throw new AdminServiceError(400, "Invalid history request");

  const kind = typeof input.kind === "string" ? input.kind : "";
  const id = typeof input.id === "string" ? input.id : "";
  // Both halves must be present and bounded: this is a lookup, not a scan.
  if (!/^[a-z_]{1,32}$/.test(kind))
    throw new AdminServiceError(400, "Invalid history target kind");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id))
    throw new AdminServiceError(400, "Invalid history target identifier");

  return withCurrentControlProjection(pool, actor, async (client, current) => {
    if (current.role === "analyst") {
      throw new AdminServiceError(
        403,
        "Record history is not available to analysts"
      );
    }
    const summaryOnly = current.role === "moderator";
    const rows_ = await rows(
      client,
      `SELECT a.id::text,
          ${summaryOnly ? "''::text" : "a.actor_name"} AS actor_name,
          a.actor_role,
          a.action,
          a.target_kind,
          ${summaryOnly ? "''::text" : "a.target_id"} AS target_id,
          ${summaryOnly ? "'Audit details are redacted'::text" : "a.note"} AS note,
          a.created_at
         FROM circles_admin.audit a
        WHERE a.target_kind = $1
          AND a.target_id = $2
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 50`,
      [kind, id]
    );
    return rows_.map(auditItem);
  });
}
