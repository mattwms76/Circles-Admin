// Author: Grok
import type { AdminRole } from "./admin";

export const RETAINED_METRICS_VERSION = 1 as const;
export const RETAINED_METRICS_MAX_DAYS = 90;
const DAY_MS = 86_400_000;
export const RETAINED_METRIC_DEFINITIONS = {
  publicCircles:
    "Retained public circles in the actor's current verified age space, excluding inaccessible or suspended owners. Not active-circle or historical creation events.",
  publicPosts:
    "Retained currently visible posts in public circles or the public feed, in the actor's verified current and creation age space; excludes blocks, suspension and every takedown source. Not global/private post totals or historical events.",
  activeHostLeases:
    "Non-identifying current host leases with a stream and heartbeat newer than 45 seconds at generation time. Not people, viewers or DAU.",
  follows:
    "Already-sanctioned non-identifying retained follow-edge total. Not unique users or a graph projection.",
  activityItems:
    "Already-sanctioned retained activity-row health total. No recipient, actor, createdAt or event-history projection.",
  unreadActivityItems:
    "Retained activity rows whose readAt is null. Not unread people or sessions.",
  uploads:
    "Already-sanctioned retained social-upload health total. No owners, locators or createdAt projection.",
  uploadBytes:
    "Sum of retained social-upload bytes. Deletion/pruning changes this health measurement; not historical upload volume.",
  claimedUploads:
    "Retained social-upload rows whose claimedAt is non-null. No claim timestamps are exposed.",
} as const;
export type RetainedMetricKey = keyof typeof RETAINED_METRIC_DEFINITIONS;
export const RETAINED_METRIC_KEYS = Object.keys(
  RETAINED_METRIC_DEFINITIONS
) as RetainedMetricKey[];
export type RetainedMetricsInterval = {
  from: string;
  to: string;
  timeZone: "UTC";
  bucket: "day";
  days: number;
};
export type RetainedMeasurement =
  | { status: "measured"; value: number }
  | { status: "unavailable"; value: null };
export type RetainedMetricsBucket = {
  from: string;
  to: string;
  publicCircles: number | null;
  publicPosts: number | null;
};
export type RetainedMetricsUnavailableReason =
  | "not-integrated"
  | "capability"
  | "source"
  | "query"
  | "invalid-response"
  | "scope";
export type RetainedMetrics = {
  schemaVersion: typeof RETAINED_METRICS_VERSION;
  generatedAt: string | null;
  interval: RetainedMetricsInterval;
  scope: {
    kind: "public-directory-retained";
    operatorRole: AdminRole | null;
    ageBand: "teen" | "adult" | null;
    ageEligibility: "verified-only";
  };
  definitions: typeof RETAINED_METRIC_DEFINITIONS;
  metrics: Record<RetainedMetricKey, RetainedMeasurement>;
  buckets: RetainedMetricsBucket[];
  legacyTotals: null;
  unavailableReason: RetainedMetricsUnavailableReason | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function exact(
  value: Record<string, unknown>,
  keys: readonly string[]
): boolean {
  return (
    Object.keys(value).length === keys.length &&
    Object.keys(value).every(key => keys.includes(key))
  );
}
function midnight(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^(?:19[7-9]\d|[2-9]\d{3})-\d{2}-\d{2}T00:00:00\.000Z$/.test(value)
  )
    return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}
export function parseRetainedMetricsWindow(
  input: unknown
): RetainedMetricsInterval {
  if (
    !record(input) ||
    !exact(input, ["from", "to"]) ||
    !midnight(input.from) ||
    !midnight(input.to)
  ) {
    throw new Error(
      "Use exact from/to UTC-midnight ISO timestamps; no additional filters are accepted"
    );
  }
  const days = (Date.parse(input.to) - Date.parse(input.from)) / DAY_MS;
  if (!Number.isInteger(days) || days < 1 || days > RETAINED_METRICS_MAX_DAYS)
    throw new Error(
      "Retained metrics require 1–90 UTC day buckets in [from,to)"
    );
  return {
    from: input.from,
    to: input.to,
    timeZone: "UTC",
    bucket: "day",
    days,
  };
}
/** Last completed UTC days; the current, incomplete day is not silently included. */
export function retainedMetricsWindow(
  days: number,
  now = new Date()
): RetainedMetricsInterval {
  const to = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  return parseRetainedMetricsWindow({
    from: new Date(to.getTime() - days * DAY_MS).toISOString(),
    to: to.toISOString(),
  });
}
function assertInterval(interval: RetainedMetricsInterval): void {
  const checked = parseRetainedMetricsWindow({
    from: interval.from,
    to: interval.to,
  });
  if (
    interval.days !== checked.days ||
    interval.timeZone !== "UTC" ||
    interval.bucket !== "day"
  ) {
    throw new Error("Invalid bounded UTC interval");
  }
}
export function retainedMetricsBuckets(
  interval: RetainedMetricsInterval
): RetainedMetricsBucket[] {
  assertInterval(interval);
  return Array.from({ length: interval.days }, (_, i) => ({
    from: new Date(Date.parse(interval.from) + i * DAY_MS).toISOString(),
    to: new Date(Date.parse(interval.from) + (i + 1) * DAY_MS).toISOString(),
    publicCircles: null,
    publicPosts: null,
  }));
}
export function unavailableRetainedMetrics(
  interval: RetainedMetricsInterval,
  reason: RetainedMetricsUnavailableReason
): RetainedMetrics {
  return {
    schemaVersion: RETAINED_METRICS_VERSION,
    generatedAt: null,
    interval,
    scope: {
      kind: "public-directory-retained",
      operatorRole: null,
      ageBand: null,
      ageEligibility: "verified-only",
    },
    definitions: RETAINED_METRIC_DEFINITIONS,
    metrics: Object.fromEntries(
      RETAINED_METRIC_KEYS.map(key => [
        key,
        { status: "unavailable", value: null },
      ])
    ) as RetainedMetrics["metrics"],
    buckets: retainedMetricsBuckets(interval),
    legacyTotals: null,
    unavailableReason: reason,
  };
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function role(value: unknown): value is AdminRole {
  return (
    value === "owner" ||
    value === "admin" ||
    value === "moderator" ||
    value === "analyst"
  );
}
/** Parse the fixed SQL projection. No coercion of null/absent/string into zero. */
export function parseRetainedMetricsProjection(
  value: unknown,
  interval: RetainedMetricsInterval
): RetainedMetrics {
  if (
    !record(value) ||
    !exact(value, [
      "schemaVersion",
      "generatedAt",
      "from",
      "to",
      "operatorRole",
      "ageBand",
      "metrics",
      "buckets",
    ]) ||
    value.schemaVersion !== RETAINED_METRICS_VERSION ||
    value.from !== interval.from ||
    value.to !== interval.to ||
    !role(value.operatorRole) ||
    !["teen", "adult", null].includes(value.ageBand as string | null)
  )
    throw new Error("Invalid retained metric projection");
  if (
    typeof value.generatedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.generatedAt) ||
    !Number.isFinite(Date.parse(value.generatedAt)) ||
    new Date(value.generatedAt).toISOString() !== value.generatedAt
  )
    throw new Error("Invalid generation time");
  if (
    !record(value.metrics) ||
    !exact(value.metrics, RETAINED_METRIC_KEYS) ||
    !Array.isArray(value.buckets) ||
    value.buckets.length !== interval.days
  )
    throw new Error("Invalid metric shape");
  const result = unavailableRetainedMetrics(interval, "scope");
  result.generatedAt = value.generatedAt;
  result.scope.operatorRole = value.operatorRole;
  result.scope.ageBand = value.ageBand as "teen" | "adult" | null;
  for (const key of RETAINED_METRIC_KEYS) {
    const measurement = value.metrics[key];
    const directory = key === "publicCircles" || key === "publicPosts";
    if (measurement === null && directory && value.ageBand === null) continue;
    if (!count(measurement) || (directory && value.ageBand === null))
      throw new Error("Invalid measured value");
    result.metrics[key] = { status: "measured", value: measurement };
  }
  result.buckets = value.buckets.map((bucket, index) => {
    const expected = result.buckets[index]!;
    if (
      !record(bucket) ||
      !exact(bucket, ["from", "to", "publicCircles", "publicPosts"]) ||
      bucket.from !== expected.from ||
      bucket.to !== expected.to
    )
      throw new Error("Invalid bucket order or bounds");
    for (const key of ["publicCircles", "publicPosts"] as const) {
      if (value.ageBand === null ? bucket[key] !== null : !count(bucket[key]))
        throw new Error("Invalid bucket measurement");
    }
    return bucket as RetainedMetricsBucket;
  });
  for (const key of ["publicCircles", "publicPosts"] as const) {
    const total = result.metrics[key].value;
    if (total !== null) {
      const sum = result.buckets.reduce((n, b) => n + (b[key] ?? 0), 0);
      if (!Number.isSafeInteger(sum) || sum > total)
        throw new Error("Buckets exceed retained total");
    }
  }
  result.unavailableReason = value.ageBand === null ? "scope" : null;
  return result;
}
/** HTTP DTO validation includes frozen definitions; stale/foreign data fails closed. */
export function parseRetainedMetricsDto(
  value: unknown,
  interval: RetainedMetricsInterval
): RetainedMetrics {
  assertInterval(interval);
  if (
    !record(value) ||
    !exact(value, [
      "schemaVersion",
      "generatedAt",
      "interval",
      "scope",
      "definitions",
      "metrics",
      "buckets",
      "legacyTotals",
      "unavailableReason",
    ]) ||
    value.schemaVersion !== RETAINED_METRICS_VERSION ||
    value.legacyTotals !== null ||
    !record(value.interval) ||
    !exact(value.interval, ["from", "to", "timeZone", "bucket", "days"]) ||
    value.interval.from !== interval.from ||
    value.interval.to !== interval.to ||
    value.interval.timeZone !== "UTC" ||
    value.interval.bucket !== "day" ||
    value.interval.days !== interval.days ||
    !record(value.scope) ||
    !exact(value.scope, [
      "kind",
      "operatorRole",
      "ageBand",
      "ageEligibility",
    ]) ||
    value.scope.kind !== "public-directory-retained" ||
    value.scope.ageEligibility !== "verified-only" ||
    !record(value.definitions) ||
    !exact(value.definitions, RETAINED_METRIC_KEYS) ||
    RETAINED_METRIC_KEYS.some(
      key =>
        (value.definitions as Record<string, unknown>)[key] !==
        RETAINED_METRIC_DEFINITIONS[key]
    )
  )
    throw new Error("Invalid retained metrics DTO");
  if (value.generatedAt === null) {
    const reasons = [
      "not-integrated",
      "capability",
      "source",
      "query",
      "invalid-response",
      "scope",
    ];
    if (!reasons.includes(String(value.unavailableReason)))
      throw new Error("Invalid unavailable reason");
    const expected = unavailableRetainedMetrics(
      interval,
      value.unavailableReason as RetainedMetricsUnavailableReason
    );
    if (
      value.scope.operatorRole !== null ||
      value.scope.ageBand !== null ||
      !record(value.metrics) ||
      !exact(value.metrics, RETAINED_METRIC_KEYS) ||
      RETAINED_METRIC_KEYS.some(key => {
        const m = (value.metrics as Record<string, unknown>)[key];
        return (
          !record(m) ||
          !exact(m, ["status", "value"]) ||
          m.status !== "unavailable" ||
          m.value !== null
        );
      }) ||
      !Array.isArray(value.buckets) ||
      value.buckets.length !== interval.days ||
      value.buckets.some((bucket, index) => {
        const expectedBucket = expected.buckets[index]!;
        return (
          !record(bucket) ||
          !exact(bucket, ["from", "to", "publicCircles", "publicPosts"]) ||
          bucket.from !== expectedBucket.from ||
          bucket.to !== expectedBucket.to ||
          bucket.publicCircles !== null ||
          bucket.publicPosts !== null
        );
      })
    )
      throw new Error("Unavailable must not contain measurements");
    return expected;
  }
  if (!record(value.metrics) || !exact(value.metrics, RETAINED_METRIC_KEYS))
    throw new Error("Invalid measurement shape");
  const metrics: Record<string, number | null> = {};
  for (const key of RETAINED_METRIC_KEYS) {
    const m = value.metrics[key];
    if (
      !record(m) ||
      !exact(m, ["status", "value"]) ||
      (m.status === "measured"
        ? !count(m.value)
        : m.status !== "unavailable" || m.value !== null)
    )
      throw new Error("Invalid measurement availability");
    metrics[key] = m.value as number | null;
  }
  const parsed = parseRetainedMetricsProjection(
    {
      schemaVersion: value.schemaVersion,
      generatedAt: value.generatedAt,
      from: interval.from,
      to: interval.to,
      operatorRole: value.scope.operatorRole,
      ageBand: value.scope.ageBand,
      metrics,
      buckets: value.buckets,
    },
    interval
  );
  if (parsed.unavailableReason !== value.unavailableReason)
    throw new Error("Invalid scope availability");
  return parsed;
}
