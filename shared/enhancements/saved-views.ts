import type { AdminRole } from "../admin";
import { CATALOG_TABLE_POLICIES } from "../catalog-table-policies";
import { type SourceTable, type TablePolicy } from "../parity";
import { TABLE_POLICIES } from "../parity-policy";

const SOURCE_POLICIES: Record<SourceTable, TablePolicy> = {
  ...TABLE_POLICIES,
  ...CATALOG_TABLE_POLICIES,
};

/** Browser-local preference limits. These do not authorize source access. */
export const SAVED_VIEW_LIMITS = {
  maxViews: 10,
  maxNameCodePoints: 60,
  maxQueryCodePoints: 128,
  maxScopeDigits: 10,
  minLimit: 1,
  maxLimit: 50,
} as const;

const sourceTables = new Set<string>(Object.keys(SOURCE_POLICIES));

export interface SavedViewIdentity {
  mode: "demo" | "live";
  operatorId: string;
  role: AdminRole;
}

/**
 * The complete persisted shape. It intentionally excludes rows, notes, account
 * details, tokens, and all other request or source response data.
 */
export interface SavedView {
  id: string;
  name: string;
  table: SourceTable;
  q: string;
  scope: string;
  limit: number;
}

export interface SavedViewDraft {
  name: string;
  table: SourceTable;
  q: string;
  scope: string;
  limit: number;
}

export type SavedViewValidation =
  { ok: true; value: SavedView } | { ok: false; error: string };

export function codePointLength(value: string): number {
  return Array.from(value).length;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function validId(value: string) {
  return /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

function validTable(value: string): value is SourceTable {
  return sourceTables.has(value);
}

/**
 * Normalizes only the allowed persisted fields. Unknown object properties are
 * deliberately discarded rather than carried through browser storage.
 */
export function validateSavedView(value: unknown): SavedViewValidation {
  if (!isObject(value))
    return { ok: false, error: "A saved view must be an object." };

  const id = asString(value.id);
  const rawName = asString(value.name);
  const table = asString(value.table);
  const q = asString(value.q);
  const scope = asString(value.scope);
  const limit = value.limit;

  if (!id || !validId(id)) {
    return { ok: false, error: "Saved view ID is invalid." };
  }
  if (rawName === null)
    return { ok: false, error: "Saved view name is invalid." };
  const name = rawName.trim();
  if (!name) return { ok: false, error: "Enter a name for this saved view." };
  if (codePointLength(name) > SAVED_VIEW_LIMITS.maxNameCodePoints) {
    return {
      ok: false,
      error: `Saved view names can contain at most ${SAVED_VIEW_LIMITS.maxNameCodePoints} code points.`,
    };
  }
  if (!table || !validTable(table)) {
    return {
      ok: false,
      error: "Saved view table is not in the generated schema.",
    };
  }
  if (q === null || codePointLength(q) > SAVED_VIEW_LIMITS.maxQueryCodePoints) {
    return {
      ok: false,
      error: `Saved view queries can contain at most ${SAVED_VIEW_LIMITS.maxQueryCodePoints} code points.`,
    };
  }
  if (
    scope === null ||
    (scope !== "" &&
      (!/^\d+$/.test(scope) || scope.length > SAVED_VIEW_LIMITS.maxScopeDigits))
  ) {
    return {
      ok: false,
      error: `Saved view scope must be empty or up to ${SAVED_VIEW_LIMITS.maxScopeDigits} numeric characters.`,
    };
  }
  if (
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < SAVED_VIEW_LIMITS.minLimit ||
    limit > SAVED_VIEW_LIMITS.maxLimit
  ) {
    return {
      ok: false,
      error: `Saved view rows must be an integer from ${SAVED_VIEW_LIMITS.minLimit} to ${SAVED_VIEW_LIMITS.maxLimit}.`,
    };
  }

  // Preserve the raw bounded-input check above, then store the same query that
  // an ordinary data request uses. Aggregate policies never accept a query.
  const normalizedQuery =
    SOURCE_POLICIES[table].classification === "aggregate" ? "" : q.trim();

  return {
    ok: true,
    value: {
      id: id ?? "",
      name,
      table,
      q: normalizedQuery,
      scope,
      limit,
    },
  };
}

/** Creates a validated persisted view and never retains extra draft properties. */
export function createSavedView(
  id: string,
  draft: SavedViewDraft
): SavedViewValidation {
  return validateSavedView({ id, ...draft });
}

/**
 * UI-only availability check. It applies the generated, static table policy as
 * a fail-closed ceiling, then honors any narrower current policy/table list.
 * It does not interpret a saved scope as source authority.
 */
export function canLoadSavedView(
  view: Pick<SavedView, "table">,
  role: AdminRole,
  policies?: Readonly<Partial<Record<SourceTable, TablePolicy>>>,
  accessibleTables?: readonly SourceTable[]
): boolean {
  const baseline = SOURCE_POLICIES[view.table];
  if (!baseline || !baseline.readRoles.includes(role)) return false;

  const current = policies?.[view.table];
  if (policies && (!current || !current.readRoles.includes(role))) return false;
  if (accessibleTables && !accessibleTables.includes(view.table)) return false;
  return true;
}
