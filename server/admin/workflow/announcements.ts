// Author: Grok
import { randomUUID } from "node:crypto";
import {
  ANNOUNCEMENT_LIMITS,
  validateAnnouncement,
  validateAnnouncementId,
  type Announcement,
} from "@shared/workflow/announcements";
import { AdminServiceError } from "../service";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import {
  ALL_ROLES,
  OWNER_ONLY,
  appendAudit,
  badRequest,
  iso,
  text,
  translateConstraint,
  withWorkflowTx,
  type Row,
} from "./authority";

function toAnnouncement(row: Row): Announcement {
  return {
    id: text(row.id),
    title: text(row.title),
    body: text(row.body),
    severity: text(row.severity) as Announcement["severity"],
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    withdrawnAt: row.withdrawn_at ? iso(row.withdrawn_at) : null,
    authorName: text(row.author_name),
  };
}

const SELECT = `
  SELECT a.id::text, a.title, a.body, a.severity, a.starts_at, a.ends_at,
         a.withdrawn_at, o.name AS author_name
    FROM circles_admin.announcements a
    JOIN circles_admin.operators o ON o.id = a.created_by`;

export async function listAnnouncements(
  pool: AdminTransactionalPool,
  actor: AdminIdentity
): Promise<Announcement[]> {
  return withWorkflowTx(pool, actor, ALL_ROLES, async client => {
    const result = await client.query<Row>(
      `${SELECT} ORDER BY a.starts_at DESC, a.id LIMIT 50`
    );
    return result.rows.map(toAnnouncement);
  });
}

export async function createAnnouncement(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<Announcement> {
  const parsed = validateAnnouncement(raw);
  if (!parsed.ok) throw badRequest(parsed.error);
  const input = parsed.value;
  if (Date.parse(input.endsAt) <= Date.now())
    throw badRequest("The end must be in the future");
  return withWorkflowTx(pool, actor, OWNER_ONLY, async (client, ctx) => {
    // Serialise creators so two owners cannot both slip under the cap.
    await client.query(
      `SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('circles_admin.announcements'))`
    );
    const live = await client.query<Row>(
      `SELECT count(*)::int AS total FROM circles_admin.announcements
        WHERE withdrawn_at IS NULL AND ends_at > now()`
    );
    if (Number(live.rows[0]?.total ?? 0) >= ANNOUNCEMENT_LIMITS.maxActive)
      throw new AdminServiceError(
        409,
        `At most ${ANNOUNCEMENT_LIMITS.maxActive} announcements can be active or scheduled; withdraw one first`
      );
    const id = randomUUID();
    try {
      await client.query(
        `INSERT INTO circles_admin.announcements
           (id, title, body, severity, starts_at, ends_at, created_by)
         VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7::uuid)`,
        [
          id,
          input.title,
          input.body,
          input.severity,
          input.startsAt,
          input.endsAt,
          ctx.actor.operatorId,
        ]
      );
    } catch (error) {
      return translateConstraint(error, {
        check: "That announcement was not accepted",
      });
    }
    await appendAudit(client, ctx, {
      action: "announcement.create",
      targetKind: "announcement",
      targetId: id,
      note: "Announcement created",
      metadata: {
        severity: input.severity,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      },
    });
    const created = await client.query<Row>(`${SELECT} WHERE a.id = $1::uuid`, [
      id,
    ]);
    return toAnnouncement(created.rows[0] ?? {});
  });
}

export async function withdrawAnnouncement(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  rawId: unknown
): Promise<void> {
  const id = validateAnnouncementId(rawId);
  if (!id) throw badRequest("Announcement id is invalid");
  return withWorkflowTx(pool, actor, OWNER_ONLY, async (client, ctx) => {
    const result = await client.query(
      `UPDATE circles_admin.announcements SET withdrawn_at = now()
        WHERE id = $1::uuid AND withdrawn_at IS NULL`,
      [id]
    );
    if (result.rowCount === 0)
      throw new AdminServiceError(
        404,
        "No active announcement matches that id"
      );
    await appendAudit(client, ctx, {
      action: "announcement.withdraw",
      targetKind: "announcement",
      targetId: id,
      note: "Announcement withdrawn",
    });
  });
}
