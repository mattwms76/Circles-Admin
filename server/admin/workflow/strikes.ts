// Author: Grok
import {
  computeStrikes,
  type StrikeEvent,
  type StrikeSummary,
} from "@shared/workflow/strikes";
import { NUMERIC_ID } from "@shared/workflow/text";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import {
  ACTOR_ROLES,
  badRequest,
  iso,
  text,
  withWorkflowTx,
  type Row,
} from "./authority";

const LOOKBACK_DAYS = 365;
const EVENT_CAP = 500;

/**
 * Advisory history for one user: how many recent reports about them were acted
 * on or dismissed, and any suspensions the console recorded. It reads existing
 * sources only (safety reports and the audit log), selects no reporter identity,
 * and changes nothing. Reporters are never selected.
 */
export async function loadUserStrikes(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawUserId: unknown,
  now: number = Date.now()
): Promise<StrikeSummary> {
  if (typeof rawUserId !== "string" || !NUMERIC_ID.test(rawUserId))
    throw badRequest("User id is invalid");
  return withWorkflowTx(pool, actor, ACTOR_ROLES, async client => {
    const reports = await client.query<Row>(
      `SELECT status, "createdAt" AS created_at, "reviewedAt" AS reviewed_at
         FROM circles_app."safetyReports"
        WHERE "subjectUserId" = $1::int
          AND "createdAt" > now() - make_interval(days => $2::int)
        ORDER BY id DESC LIMIT ${EVENT_CAP}`,
      [rawUserId, LOOKBACK_DAYS]
    );
    const suspensions = await client.query<Row>(
      `SELECT created_at FROM circles_admin.audit
        WHERE action = 'user.suspend' AND target_kind = 'user' AND target_id = $1
          AND created_at > now() - make_interval(days => $2::int)
        ORDER BY created_at DESC LIMIT 100`,
      [rawUserId, LOOKBACK_DAYS]
    );
    const events: StrikeEvent[] = [];
    for (const row of reports.rows) {
      const status = text(row.status);
      if (status === "open")
        events.push({ kind: "report_open", at: iso(row.created_at) });
      else if (status === "actioned")
        events.push({
          kind: "report_actioned",
          at: iso(row.reviewed_at) || iso(row.created_at),
        });
      else if (status === "dismissed")
        events.push({
          kind: "report_dismissed",
          at: iso(row.reviewed_at) || iso(row.created_at),
        });
    }
    for (const row of suspensions.rows)
      events.push({ kind: "suspension", at: iso(row.created_at) });
    return computeStrikes(events, now);
  });
}
