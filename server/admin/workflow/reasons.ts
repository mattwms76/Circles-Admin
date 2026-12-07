// Author: Grok
import { randomUUID } from "node:crypto";
import {
  REASON_LIMITS,
  validateReasonTemplate,
  type ReasonTemplate,
} from "@shared/workflow/reasons";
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

function toTemplate(row: Row): ReasonTemplate {
  return {
    id: text(row.id),
    kind: text(row.kind) as ReasonTemplate["kind"],
    title: text(row.title),
    body: text(row.body),
    active: flag(row.active),
  };
}

const COLUMNS = "id::text, kind, title, body, active";

export async function listReasonTemplates(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<ReasonTemplate[]> {
  return withWorkflowTx(pool, actor, ALL_ROLES, async client => {
    const result = await client.query<Row>(
      `SELECT ${COLUMNS} FROM circles_admin.reason_templates
        ORDER BY kind, title LIMIT 200`
    );
    return result.rows.map(toTemplate);
  });
}

export async function saveReasonTemplate(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<ReasonTemplate> {
  const parsed = validateReasonTemplate(raw);
  if (!parsed.ok) throw badRequest(parsed.error);
  const input = parsed.value;
  return withWorkflowTx(pool, actor, MANAGER_ROLES, async (client, ctx) => {
    if (input.active) {
      const active = await client.query<Row>(
        `SELECT count(*)::int AS total FROM circles_admin.reason_templates
          WHERE kind = $1 AND active = true AND ($2::uuid IS NULL OR id <> $2::uuid)`,
        [input.kind, input.id ?? null]
      );
      if (Number(active.rows[0]?.total ?? 0) >= REASON_LIMITS.maxActivePerKind)
        throw new AdminServiceError(
          409,
          `At most ${REASON_LIMITS.maxActivePerKind} ${input.kind} reasons can be active; deactivate one first`
        );
    }
    try {
      let row: Row | undefined;
      if (input.id) {
        const updated = await client.query<Row>(
          `UPDATE circles_admin.reason_templates
              SET kind = $2, title = $3, body = $4, active = $5
            WHERE id = $1::uuid
            RETURNING ${COLUMNS}`,
          [input.id, input.kind, input.title, input.body, input.active]
        );
        row = updated.rows[0];
        if (!row) throw new AdminServiceError(404, "No such reason template");
      } else {
        const created = await client.query<Row>(
          `INSERT INTO circles_admin.reason_templates
             (id, kind, title, body, active, created_by)
           VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid)
           RETURNING ${COLUMNS}`,
          [
            randomUUID(),
            input.kind,
            input.title,
            input.body,
            input.active,
            ctx.actor.operatorId,
          ]
        );
        row = created.rows[0];
      }
      const template = toTemplate(row ?? {});
      await appendAudit(client, ctx, {
        action: input.id ? "reason_template.update" : "reason_template.create",
        targetKind: "reason_template",
        targetId: template.id,
        note: input.id ? "Decision reason updated" : "Decision reason created",
        metadata: { kind: template.kind, active: template.active },
      });
      return template;
    } catch (error) {
      if (error instanceof AdminServiceError) throw error;
      return translateConstraint(error, {
        unique: "A reason with that title already exists for this decision",
        check: "That reason was not accepted",
      });
    }
  });
}
