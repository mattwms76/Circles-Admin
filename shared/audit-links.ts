// Author: Grok
import type { AuditTargetKind } from "./admin";

/**
 * Where an audit row's target lives in the console, if anywhere.
 *
 * Audit rows are historical: the target may have been deleted, and the row must
 * stay readable either way. So this only answers "which page would show this
 * record if it still exists" — the caller decides what to render when the
 * target turns out to be gone.
 */
const ROUTES: Record<string, (id: string) => string> = {
  user: id => `/users?record=${encodeURIComponent(id)}`,
  circle: id => `/circles?record=${encodeURIComponent(id)}`,
  post: id => `/content?record=${encodeURIComponent(id)}`,
  report: id => `/reports?record=${encodeURIComponent(id)}`,
  stream: id => `/live?record=${encodeURIComponent(id)}`,
  operator: id => `/team?record=${encodeURIComponent(id)}`,
  // A moderation case is reviewed from the reports queue surface.
  moderation_case: id => `/reports?record=${encodeURIComponent(id)}`,
  // Platform settings are a singleton with no per-record page.
  settings: () => "/settings",
};

export type AuditTargetLink = {
  href: string;
  /** Human label for the destination, used for the link's accessible name. */
  label: string;
};

const LABELS: Record<string, string> = {
  user: "user",
  circle: "circle",
  post: "post",
  report: "report",
  stream: "live stream",
  operator: "operator",
  moderation_case: "moderation case",
  settings: "platform settings",
};

/**
 * Resolves an audit target to a console link. Returns null for a kind this
 * console has no surface for, so the caller renders plain text instead of
 * inventing a dead path.
 */
export function auditTargetLink(
  targetKind: string,
  targetId: string
): AuditTargetLink | null {
  const route = ROUTES[targetKind];
  if (!route) return null;
  // `operator.save` records the literal "new" before a record exists.
  if (targetKind === "operator" && (!targetId || targetId === "new"))
    return null;
  if (targetKind !== "settings" && !targetId) return null;
  return {
    href: route(targetId),
    label: LABELS[targetKind] ?? targetKind,
  };
}

export function isKnownAuditTargetKind(kind: string): kind is AuditTargetKind {
  return Object.hasOwn(ROUTES, kind);
}
