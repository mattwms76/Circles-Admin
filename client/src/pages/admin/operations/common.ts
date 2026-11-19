import * as React from "react";
import {
  type AdminAction,
  type AdminReport,
  type AdminSnapshot,
  type PageKey,
} from "@shared/admin";

export const PAGE_SIZE = 8;

export type CanPerform = (type: AdminAction["type"]) => boolean;

export type ActionRunner = (action: AdminAction) => Promise<void>;

export type StatusFilter<T extends string> = "all" | T;

export const ROLE_DESCRIPTIONS = {
  owner:
    "Full platform administration, settings, operator provisioning, and audit oversight.",
  admin:
    "User and circle administration, platform settings, and moderation operations.",
  moderator:
    "Reports, content, and live-stream moderation without account or settings access.",
  analyst:
    "Read-only operational data and analytics; live audit access is limited to permitted aggregate counts.",
} as const;

function normalize(value: unknown) {
  return String(value ?? "").toLocaleLowerCase();
}

export function matches(query: string, ...values: unknown[]) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = values.map(normalize).join(" ");
  return terms.every(term => haystack.includes(term));
}

export function formatDate(value: string, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

export function pageItems<T>(items: T[], page: number) {
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  return {
    totalPages,
    currentPage,
    items: items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
  };
}

export function toneForStatus(status: string) {
  if (["active", "published", "resolved", "live"].includes(status))
    return "green" as const;
  if (["suspended", "removed", "revoked"].includes(status))
    return "coral" as const;
  if (["open", "reviewing", "paused"].includes(status)) return "amber" as const;
  return "neutral" as const;
}

export function toneForPriority(priority: AdminReport["priority"]) {
  return priority === "high"
    ? "coral"
    : priority === "medium"
      ? "amber"
      : "neutral";
}

export function titleCase(value: string) {
  return value.replace(/\b\w/g, letter => letter.toUpperCase());
}

export function useIdentityReset(
  reset: () => void,
  actorId: string,
  mode: AdminSnapshot["connection"]["mode"]
) {
  // Each view owns its filters and drafts. Switching administrator or connection resets those local values.
  const previousIdentity = React.useRef(`${actorId}:${mode}`);
  React.useEffect(() => {
    const identity = `${actorId}:${mode}`;
    if (previousIdentity.current !== identity) {
      previousIdentity.current = identity;
      reset();
    }
  }, [actorId, mode, reset]);
}

export const LIVE_SOURCE_SNAPSHOT_PAGES = new Set<PageKey>([
  "users",
  "circles",
  "content",
  "reports",
  "live",
]);

export function isPrivateLiveSourceSnapshot(data: AdminSnapshot): boolean {
  return (
    data.connection.mode === "live" &&
    data.source?.projection === "private-projection"
  );
}

export type PageProps = {
  data: AdminSnapshot;
  search: string;
  can: CanPerform;
  runAction: ActionRunner;
  busy: boolean;
  error: string;
};
