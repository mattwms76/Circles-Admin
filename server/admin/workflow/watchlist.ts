// Author: Grok
import { randomUUID } from "node:crypto";
import {
  WATCHLIST_LIMITS,
  validateWatchlistTerm,
  type WatchlistTerm,
} from "@shared/workflow/watchlist";
import { UUID } from "@shared/workflow/text";
import { AdminServiceError } from "../service";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import {
  ALL_ROLES,
  MANAGER_ROLES,
  appendAudit,
  badRequest,
  flag,
  text,
  translateConstraint,
  withWorkflowTx,
  type Row,
} from "./authority";

function toTerm(row: Row): WatchlistTerm {
  return {
    id: text(row.id),
    term: text(row.term),
    wholeWord: flag(row.whole_word),
    active: flag(row.active),
  };
}

const COLUMNS = "id::text, term, whole_word, active";

export async function listWatchlist(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<WatchlistTerm[]> {
  return withWorkflowTx(pool, actor, ALL_ROLES, async client => {
    const result = await client.query<Row>(
      `SELECT ${COLUMNS} FROM circles_admin.watchlist_terms
        ORDER BY term LIMIT ${WATCHLIST_LIMITS.maxTerms}`
    );
    return result.rows.map(toTerm);
  });
}

export async function saveWatchlistTerm(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<WatchlistTerm> {
  const parsed = validateWatchlistTerm(raw);
  if (!parsed.ok) throw badRequest(parsed.error);
  const input = parsed.value;
  return withWorkflowTx(pool, actor, MANAGER_ROLES, async (client, ctx) => {
    try {
      let row: Row | undefined;
      if (input.id) {
        const updated = await client.query<Row>(
          `UPDATE circles_admin.watchlist_terms
              SET term = $2, whole_word = $3, active = $4
            WHERE id = $1::uuid
            RETURNING ${COLUMNS}`,
          [input.id, input.term, input.wholeWord, input.active]
        );
        row = updated.rows[0];
        if (!row) throw new AdminServiceError(404, "No such watchlist term");
      } else {
        const total = await client.query<Row>(
          `SELECT count(*)::int AS total FROM circles_admin.watchlist_terms`
        );
        if (Number(total.rows[0]?.total ?? 0) >= WATCHLIST_LIMITS.maxTerms)
          throw new AdminServiceError(
            409,
            `The watchlist is limited to ${WATCHLIST_LIMITS.maxTerms} terms`
          );
        const created = await client.query<Row>(
          `INSERT INTO circles_admin.watchlist_terms
             (id, term, whole_word, active, created_by)
           VALUES ($1::uuid, $2, $3, $4, $5::uuid)
           RETURNING ${COLUMNS}`,
          [
            randomUUID(),
            input.term,
            input.wholeWord,
            input.active,
            ctx.actor.operatorId,
          ]
        );
        row = created.rows[0];
      }
      const term = toTerm(row ?? {});
      await appendAudit(client, ctx, {
        action: input.id ? "watchlist.update" : "watchlist.add",
        targetKind: "watchlist_term",
        targetId: term.id,
        note: input.id ? "Watchlist term updated" : "Watchlist term added",
        metadata: { active: term.active, wholeWord: term.wholeWord },
      });
      return term;
    } catch (error) {
      if (error instanceof AdminServiceError) throw error;
      return translateConstraint(error, {
        unique: "That term is already on the watchlist",
        check: "That term was not accepted",
      });
    }
  });
}

export async function removeWatchlistTerm(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawId: unknown
): Promise<void> {
  if (typeof rawId !== "string" || !UUID.test(rawId))
    throw badRequest("Watchlist term id is invalid");
  const id = rawId.toLowerCase();
  return withWorkflowTx(pool, actor, MANAGER_ROLES, async (client, ctx) => {
    const result = await client.query(
      `DELETE FROM circles_admin.watchlist_terms WHERE id = $1::uuid`,
      [id]
    );
    if (result.rowCount === 0)
      throw new AdminServiceError(404, "No such watchlist term");
    await appendAudit(client, ctx, {
      action: "watchlist.remove",
      targetKind: "watchlist_term",
      targetId: id,
      note: "Watchlist term removed",
    });
  });
}
