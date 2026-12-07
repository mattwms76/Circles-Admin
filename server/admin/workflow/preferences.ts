// Author: Grok
import {
  readPreferences,
  validatePreferencePatch,
  type OperatorPreferences,
} from "@shared/workflow/preferences";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import { ALL_ROLES, badRequest, withWorkflowTx, type Row } from "./authority";

/**
 * Preferences are private to the operator and change nothing about what they may
 * do, so they are not written to the audit log: a density toggle is not a
 * control-plane event. The row's policy only ever shows an operator their own row.
 */
export async function loadPreferences(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<OperatorPreferences> {
  return withWorkflowTx(pool, actor, ALL_ROLES, async client => {
    const result = await client.query<Row>(
      `SELECT prefs FROM circles_admin.operator_preferences WHERE operator_id = $1::uuid`,
      [actor.operatorId]
    );
    return readPreferences(result.rows[0]?.prefs);
  });
}

export async function updatePreferences(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<OperatorPreferences> {
  const parsed = validatePreferencePatch(raw);
  if (!parsed.ok) throw badRequest(parsed.error);
  return withWorkflowTx(pool, actor, ALL_ROLES, async client => {
    const result = await client.query<Row>(
      `INSERT INTO circles_admin.operator_preferences (operator_id, prefs)
       VALUES ($1::uuid, $2::jsonb)
       ON CONFLICT (operator_id) DO UPDATE
         SET prefs = circles_admin.operator_preferences.prefs || EXCLUDED.prefs
       RETURNING prefs`,
      [actor.operatorId, JSON.stringify(parsed.value)]
    );
    return readPreferences(result.rows[0]?.prefs);
  });
}
