// Author: Grok
import { UUID, cleanText, isRecord, onlyKeys, type Validated } from "./text";

export const REASON_KINDS = [
  "removal",
  "dismissal",
  "suspension",
  "restoration",
] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

export const REASON_LIMITS = {
  maxTitle: 60,
  maxBody: 400,
  maxActivePerKind: 20,
} as const;

export interface ReasonTemplate {
  id: string;
  kind: ReasonKind;
  title: string;
  body: string;
  active: boolean;
}

export interface ReasonTemplateInput {
  id?: string;
  kind: ReasonKind;
  title: string;
  body: string;
  active: boolean;
}

export function isReasonKind(value: unknown): value is ReasonKind {
  return (
    typeof value === "string" &&
    (REASON_KINDS as readonly string[]).includes(value)
  );
}

export function validateReasonTemplate(
  raw: unknown
): Validated<ReasonTemplateInput> {
  if (
    !isRecord(raw) ||
    !onlyKeys(raw, ["id", "kind", "title", "body", "active"])
  )
    return { ok: false, error: "Invalid reason template request" };
  if (!isReasonKind(raw.kind))
    return { ok: false, error: "Unknown reason kind" };
  if (
    raw.id !== undefined &&
    (typeof raw.id !== "string" || !UUID.test(raw.id))
  )
    return { ok: false, error: "Reason template id is invalid" };
  const title = cleanText(raw.title, 1, REASON_LIMITS.maxTitle);
  if (title === null)
    return {
      ok: false,
      error: `A title must be 1 to ${REASON_LIMITS.maxTitle} characters on one line`,
    };
  const body = cleanText(raw.body, 1, REASON_LIMITS.maxBody, true);
  if (body === null)
    return {
      ok: false,
      error: `A reason must be 1 to ${REASON_LIMITS.maxBody} characters`,
    };
  if (typeof raw.active !== "boolean")
    return { ok: false, error: "Reason template active flag is invalid" };
  return {
    ok: true,
    value: {
      ...(raw.id === undefined ? {} : { id: raw.id.toLowerCase() }),
      kind: raw.kind,
      title,
      body,
      active: raw.active,
    },
  };
}

/** Templates an operator may choose from for one kind of decision. */
export function templatesFor(
  templates: readonly ReasonTemplate[],
  kind: ReasonKind
): ReasonTemplate[] {
  return templates
    .filter(template => template.kind === kind && template.active)
    .sort((a, b) => a.title.localeCompare(b.title));
}
