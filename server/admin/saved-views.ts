import { randomUUID } from "node:crypto";
import type { AdminRole } from "@shared/admin";
import {
  validateSavedView,
  type SavedView,
  type SavedViewDraft,
} from "@shared/enhancements/saved-views";
import { AdminServiceError } from "./service";
import type {
  AdminIdentity,
  AdminTransactionalPool,
  AdminTransactionClient,
} from "./types";

/**
 * Shared saved views.
 *
 * A saved view is a navigation hint, never an authorization grant: it names a
 * table, a query and a scope, and loading it still goes through the ordinary
 * source page request, which re-authorizes against the viewing operator's role
 * and the live source policies. The author's role is stored for display only.
 *
 * Two invariants this module has to keep:
 *   1. an operator may only write their own rows, and
 *   2. RLS resolves "shared or mine" from a session-scoped GUC that this code
 *      sets inside the transaction, so a query bug cannot cross operators.
 */

/** The GUC the RLS policies read. Unset means "no operator", which fails closed. */
export const SAVED_VIEW_OPERATOR_SETTING = "circles_admin.operator_id";

export type SavedViewRow = {
  id: string;
  name: string;
  table: SavedView["table"];
  q: string;
  scope: string;
  limit: number;
  shared: boolean;
  ownerOperatorId: string;
  ownerName: string;
  updatedAt: string;
};

export type SavedViewInput = SavedViewDraft & { shared: boolean };

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function bool(value: unknown): boolean {
  return value === true || value === "t";
}

function isSavedViewId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  );
}

/**
 * Binds the current operator for RLS and runs `work` in one transaction. Every
 * statement against circles_admin.saved_views must run inside this, or the
 * policies see no operator and deny everything (which is the safe failure).
 */
async function withOperator<T>(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  work: (client: AdminTransactionClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_catalog.set_config($1, $2, true)`, [
      SAVED_VIEW_OPERATOR_SETTING,
      actor.operatorId,
    ]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the transaction is already closed */
    }
    throw error;
  } finally {
    client.release();
  }
}

function toView(row: Row): SavedViewRow {
  return {
    id: text(row.id),
    name: text(row.name),
    table: text(row.table_name) as SavedView["table"],
    q: text(row.query),
    scope: text(row.scope),
    limit: Number(row.page_limit ?? 25),
    shared: bool(row.shared),
    ownerOperatorId: text(row.owner_operator_id),
    ownerName: text(row.owner_name),
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : text(row.updated_at),
  };
}

/**
 * Parses a create/update payload. Validation reuses the same browser-local
 * contract, so a shared view can never hold something a local one could not.
 */
export function parseSavedViewInput(
  raw: unknown,
  existingId?: string
): { id: string; view: SavedView; shared: boolean } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new AdminServiceError(400, "Invalid saved view request");
  const body = raw as Record<string, unknown>;
  const allowed = ["name", "table", "q", "scope", "limit", "shared"];
  if (Object.keys(body).some(key => !allowed.includes(key)))
    throw new AdminServiceError(400, "Invalid saved view request");

  const candidate = {
    id: existingId ?? "view",
    name: body.name,
    table: body.table,
    q: body.q ?? "",
    scope: body.scope ?? "",
    limit: body.limit ?? 25,
  };
  const validated = validateSavedView(candidate);
  if (!validated.ok) throw new AdminServiceError(400, validated.error);
  if (typeof body.shared !== "boolean")
    throw new AdminServiceError(
      400,
      "A saved view must declare whether it is shared"
    );
  return {
    id: existingId ?? randomUUID(),
    view: validated.value,
    shared: body.shared,
  };
}

export async function listSavedViews(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<SavedViewRow[]> {
  return withOperator(pool, actor, async client => {
    const result = await client.query(
      `SELECT v.id::text, v.name, v.table_name, v.query, v.scope, v.page_limit,
              v.shared, v.owner_operator_id::text, o.name AS owner_name,
              v.updated_at
         FROM circles_admin.saved_views v
         JOIN circles_admin.operators o ON o.id = v.owner_operator_id
        WHERE v.shared = true OR v.owner_operator_id = $1::uuid
        ORDER BY v.updated_at DESC
        LIMIT 200`,
      [actor.operatorId]
    );
    return result.rows.map(row => toView(row as Row));
  });
}

export async function createSavedView(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<SavedViewRow> {
  const { id, view, shared } = parseSavedViewInput(raw);
  return withOperator(pool, actor, async client => {
    try {
      const result = await client.query(
        `INSERT INTO circles_admin.saved_views
           (id, owner_operator_id, name, table_name, query, scope, page_limit, shared)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8)
         RETURNING id::text, name, table_name, query, scope, page_limit, shared,
                   owner_operator_id::text, updated_at`,
        [
          id,
          actor.operatorId,
          view.name,
          view.table,
          view.q,
          view.scope,
          view.limit,
          shared,
        ]
      );
      const row = result.rows[0] as Row;
      const listed = await client.query(
        `SELECT o.name AS owner_name FROM circles_admin.operators o WHERE o.id = $1::uuid`,
        [actor.operatorId]
      );
      return toView({ ...row, owner_name: listed.rows[0]?.owner_name });
    } catch (error) {
      if ((error as { code?: unknown }).code === "23505")
        throw new AdminServiceError(
          409,
          "You already have a saved view with that name"
        );
      throw error;
    }
  });
}

export async function deleteSavedView(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  id: unknown
): Promise<void> {
  if (!isSavedViewId(id))
    throw new AdminServiceError(400, "Invalid saved view identifier");
  return withOperator(pool, actor, async client => {
    const result = await client.query(
      `DELETE FROM circles_admin.saved_views
        WHERE id = $1::uuid AND owner_operator_id = $2::uuid`,
      [id, actor.operatorId]
    );
    if (result.rowCount === 0)
      throw new AdminServiceError(
        404,
        "No saved view of yours matches that identifier"
      );
  });
}

/**
 * Renames a view the operator owns. Table/query/scope stay unchanged so a
 * rename cannot become a silent authorization change.
 */
export async function renameSavedView(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<SavedViewRow> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new AdminServiceError(400, "Invalid saved view rename request");
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !["id", "name"].includes(key)))
    throw new AdminServiceError(400, "Invalid saved view rename request");
  const id = body.id;
  if (!isSavedViewId(id))
    throw new AdminServiceError(400, "Invalid saved view identifier");
  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  if (!rawName)
    throw new AdminServiceError(400, "Enter a name for this saved view.");
  const candidate = {
    id,
    name: rawName,
    table: "users",
    q: "",
    scope: "",
    limit: 25,
  };
  // Reuse name length/shape rules without requiring the rest of the draft.
  const validated = validateSavedView(candidate);
  if (!validated.ok) throw new AdminServiceError(400, validated.error);

  return withOperator(pool, actor, async client => {
    try {
      const result = await client.query(
        `UPDATE circles_admin.saved_views
            SET name = $3, updated_at = pg_catalog.clock_timestamp()
          WHERE id = $1::uuid AND owner_operator_id = $2::uuid
          RETURNING id::text, name, table_name, query, scope, page_limit, shared,
                    owner_operator_id::text, updated_at`,
        [id, actor.operatorId, validated.value.name]
      );
      if (result.rowCount === 0)
        throw new AdminServiceError(
          404,
          "No saved view of yours matches that identifier"
        );
      const row = result.rows[0] as Row;
      const listed = await client.query(
        `SELECT o.name AS owner_name FROM circles_admin.operators o WHERE o.id = $1::uuid`,
        [actor.operatorId]
      );
      return toView({ ...row, owner_name: listed.rows[0]?.owner_name });
    } catch (error) {
      if (error instanceof AdminServiceError) throw error;
      if ((error as { code?: unknown }).code === "23505")
        throw new AdminServiceError(
          409,
          "You already have a saved view with that name"
        );
      throw error;
    }
  });
}

/** Roles that may see other operators' shared views. */
const SHARED_VIEW_ROLES: readonly AdminRole[] = ["owner", "admin", "moderator"];

/**
 * Whether this operator role is allowed to see shared views at all. Analysts
 * keep only their own: a shared view can name a specific scope id.
 */
export function roleMaySeeSharedViews(role: AdminRole): boolean {
  return SHARED_VIEW_ROLES.includes(role);
}

/** Narrow the list for the requesting role. */
export function viewsVisibleTo(
  views: SavedViewRow[],
  actor: AdminIdentity
): SavedViewRow[] {
  if (roleMaySeeSharedViews(actor.role)) return views;
  return views.filter(view => view.ownerOperatorId === actor.operatorId);
}
