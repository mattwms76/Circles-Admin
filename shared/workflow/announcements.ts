// Author: Grok
import { UUID, cleanText, isRecord, onlyKeys, type Validated } from "./text";

export const ANNOUNCEMENT_SEVERITIES = ["info", "warning", "critical"] as const;
export type AnnouncementSeverity = (typeof ANNOUNCEMENT_SEVERITIES)[number];

export const ANNOUNCEMENT_LIMITS = {
  maxTitle: 80,
  maxBody: 500,
  maxDays: 90,
  maxActive: 3,
} as const;

export interface Announcement {
  id: string;
  title: string;
  body: string;
  severity: AnnouncementSeverity;
  startsAt: string;
  endsAt: string;
  withdrawnAt: string | null;
  authorName: string;
}

export interface AnnouncementInput {
  title: string;
  body: string;
  severity: AnnouncementSeverity;
  startsAt: string;
  endsAt: string;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

function instant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && /\d{4}-\d{2}-\d{2}T/.test(value)
    ? new Date(parsed).toISOString()
    : null;
}

export function validateAnnouncement(
  raw: unknown
): Validated<AnnouncementInput> {
  if (
    !isRecord(raw) ||
    !onlyKeys(raw, ["title", "body", "severity", "startsAt", "endsAt"])
  )
    return { ok: false, error: "Invalid announcement request" };
  const title = cleanText(raw.title, 1, ANNOUNCEMENT_LIMITS.maxTitle);
  if (title === null)
    return {
      ok: false,
      error: `A title must be 1 to ${ANNOUNCEMENT_LIMITS.maxTitle} characters on one line`,
    };
  const body = cleanText(raw.body, 1, ANNOUNCEMENT_LIMITS.maxBody, true);
  if (body === null)
    return {
      ok: false,
      error: `A message must be 1 to ${ANNOUNCEMENT_LIMITS.maxBody} characters`,
    };
  if (
    typeof raw.severity !== "string" ||
    !(ANNOUNCEMENT_SEVERITIES as readonly string[]).includes(raw.severity)
  )
    return { ok: false, error: "Unknown announcement severity" };
  const startsAt = instant(raw.startsAt);
  const endsAt = instant(raw.endsAt);
  if (!startsAt || !endsAt)
    return { ok: false, error: "Start and end must be ISO date-times" };
  const span = Date.parse(endsAt) - Date.parse(startsAt);
  if (span <= 0) return { ok: false, error: "The end must be after the start" };
  if (span > ANNOUNCEMENT_LIMITS.maxDays * DAY_MS)
    return {
      ok: false,
      error: `An announcement can run for at most ${ANNOUNCEMENT_LIMITS.maxDays} days`,
    };
  return {
    ok: true,
    value: {
      title,
      body,
      severity: raw.severity as AnnouncementSeverity,
      startsAt,
      endsAt,
    },
  };
}

export function validateAnnouncementId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value)
    ? value.toLowerCase()
    : null;
}

export type AnnouncementState = "scheduled" | "active" | "ended" | "withdrawn";

export function announcementState(
  announcement: Pick<Announcement, "startsAt" | "endsAt" | "withdrawnAt">,
  now: number
): AnnouncementState {
  if (announcement.withdrawnAt) return "withdrawn";
  if (now < Date.parse(announcement.startsAt)) return "scheduled";
  if (now >= Date.parse(announcement.endsAt)) return "ended";
  return "active";
}
