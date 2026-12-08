// Author: Grok
import {
  NUMERIC_ID,
  cleanText,
  isRecord,
  onlyKeys,
  type Validated,
} from "./text";

export const NOTE_SUBJECT_KINDS = ["user", "circle", "post", "report"] as const;
export type NoteSubjectKind = (typeof NOTE_SUBJECT_KINDS)[number];

export const NOTE_LIMITS = {
  maxBody: 1000,
  pageSize: 50,
  /** How many notes one record may hold. The server and the demo both use this. */
  maxPerSubject: 200,
} as const;

export interface OperatorNote {
  id: string;
  subjectKind: NoteSubjectKind;
  subjectId: string;
  body: string;
  authorName: string;
  createdAt: string;
}

export interface NoteInput {
  subjectKind: NoteSubjectKind;
  subjectId: string;
  body: string;
}

export function isNoteSubjectKind(value: unknown): value is NoteSubjectKind {
  return (
    typeof value === "string" &&
    (NOTE_SUBJECT_KINDS as readonly string[]).includes(value)
  );
}

/** A subject reference as it appears in a query string or a body. */
export function validateNoteSubject(
  kind: unknown,
  id: unknown
): Validated<{ subjectKind: NoteSubjectKind; subjectId: string }> {
  if (!isNoteSubjectKind(kind))
    return { ok: false, error: "Unknown note subject" };
  if (typeof id !== "string" || !NUMERIC_ID.test(id))
    return { ok: false, error: "Note subject id is invalid" };
  return { ok: true, value: { subjectKind: kind, subjectId: id } };
}

export function validateNoteInput(raw: unknown): Validated<NoteInput> {
  if (!isRecord(raw) || !onlyKeys(raw, ["subjectKind", "subjectId", "body"]))
    return { ok: false, error: "Invalid note request" };
  const subject = validateNoteSubject(raw.subjectKind, raw.subjectId);
  if (!subject.ok) return subject;
  const body = cleanText(raw.body, 1, NOTE_LIMITS.maxBody, true);
  if (body === null)
    return {
      ok: false,
      error: `A note must be 1 to ${NOTE_LIMITS.maxBody} characters of plain text`,
    };
  return { ok: true, value: { ...subject.value, body } };
}
