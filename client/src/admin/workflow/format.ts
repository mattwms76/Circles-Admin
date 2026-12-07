// Author: Grok
const when = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** A readable local date-time, or the raw value when it is not a date. */
export function formatWhen(value: string): string {
  const time = Date.parse(value);
  return Number.isNaN(time) ? value : when.format(time);
}

export function formatDay(value: string): string {
  const time = Date.parse(value);
  return Number.isNaN(time) ? value : day.format(time);
}

/** "3 days" / "5 hours" / "just now" for how long ago something happened. */
export function ageLabel(value: string, now: number): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "unknown";
  const ms = Math.max(0, now - time);
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${days} ${days === 1 ? "day" : "days"}`;
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return "under an hour";
}

export function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
