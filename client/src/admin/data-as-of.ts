// Author: Grok
/**
 * "Data as of" text for the admin workspace. Operators act on a snapshot, so every page should
 * say when it was fetched, in absolute terms, not just "3 min ago".
 *
 * Demo data is labelled as such, because it was never fetched from anywhere.
 */
export type DataAsOf = {
  /** Relative age, for quick scanning: "just now", "4 min ago", "2 h ago". */
  relative: string;
  /** Absolute time in UTC, so two operators in different zones read the same moment. */
  absolute: string;
  /** Full sentence for the page. */
  sentence: string;
};

export function describeDataAsOf(
  fetchedAt: number,
  now: number,
  mode: "live" | "demo"
): DataAsOf | null {
  if (!fetchedAt) return null;
  if (mode === "demo") {
    return {
      relative: "demo",
      absolute: "",
      sentence:
        "Sample data for exploring the console. Not fetched from the live system.",
    };
  }
  const seconds = Math.max(0, Math.round((now - fetchedAt) / 1000));
  const relative =
    seconds < 60
      ? "just now"
      : seconds < 3600
        ? `${Math.floor(seconds / 60)} min ago`
        : `${Math.floor(seconds / 3600)} h ago`;
  const absolute = new Date(fetchedAt)
    .toISOString()
    .replace("T", " ")
    .slice(0, 16);
  return {
    relative,
    absolute: `${absolute} UTC`,
    sentence: `Data as of ${absolute} UTC (${relative}). Refresh to update.`,
  };
}
