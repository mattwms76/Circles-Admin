// Author: Grok
import { randomUUID } from "node:crypto";
import {
  NOTE_LIMITS,
  validateNoteInput,
  validateNoteSubject,
  type OperatorNote,
} from "@shared/workflow/notes";
import { AdminServiceError } from "../service";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import {
  ACTOR_ROLES,
  ALL_ROLES,
  appendAudit,
  badRequest,
  iso,
  text,
  withWorkflowTx,
  type Row,
} from "./authority";

/** A subject can hold this many notes; beyond it the notes need tidying up elsewhere. */
export const MAX_NOTES_PER_SUBJECT = NOTE_LIMITS.maxPerSubject;

function toNote(row: Row): OperatorNote {
  return {
    id: text(row.id),
    subjectKind: text(row.subject_kind) as OperatorNote["subjectKind"],
    subjectId: text(row.subject_id),
    body: text(row.body),
    authorName: text(row.author_name),
    createdAt: iso(row.created_at),
  };
}

const SELECT_NOTES = `
  SELECT n.id::text, n.subject_kind, n.subject_id, n.body,
         o.name AS author_name, n.created_at
    FROM circles_admin.operator_notes n
    JOIN circles_admin.operators o ON o.id = n.author_operator_id`;

export async function listNotes(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  kind: unknown,
  id: unknown
): Promise<OperatorNote[]> {
  const subject = validateNoteSubject(kind, id);
  if (!subject.ok) throw badRequest(subject.error);
  return withWorkflowTx(pool, actor, ALL_ROLES, async client => {
    const result = await client.query<Row>(
      `${SELECT_NOTES}
        WHERE n.subject_kind = $1 AND n.subject_id = $2
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT ${NOTE_LIMITS.pageSize}`,
      [subject.value.subjectKind, subject.value.subjectId]
    );
    return result.rows.map(toNote);
  });
}

export async function addNote(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  raw: unknown
): Promise<OperatorNote> {
  const parsed = validateNoteInput(raw);
  if (!parsed.ok) throw badRequest(parsed.error);
  const { subjectKind, subjectId, body } = parsed.value;
  return withWorkflowTx(pool, actor, ACTOR_ROLES, async (client, ctx) => {
    const existing = await client.query<Row>(
      `SELECT count(*)::int AS total FROM circles_admin.operator_notes
        WHERE subject_kind = $1 AND subject_id = $2`,
      [subjectKind, subjectId]
    );
    if (Number(existing.rows[0]?.total ?? 0) >= MAX_NOTES_PER_SUBJECT)
      throw new AdminServiceError(
        409,
        "This record already holds the maximum number of notes"
      );
    const id = randomUUID();
    await client.query(
      `INSERT INTO circles_admin.operator_notes
         (id, subject_kind, subject_id, body, author_operator_id)
       VALUES ($1::uuid, $2, $3, $4, $5::uuid)`,
      [id, subjectKind, subjectId, body, ctx.actor.operatorId]
    );
    await appendAudit(client, ctx, {
      action: "note.add",
      targetKind: subjectKind,
      targetId: subjectId,
      note: "Operator note added",
      metadata: { noteId: id },
    });
    const created = await client.query<Row>(
      `${SELECT_NOTES} WHERE n.id = $1::uuid`,
      [id]
    );
    return toNote(created.rows[0] ?? {});
  });
}
