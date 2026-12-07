// Author: Grok
import {
  RETAINED_METRIC_KEYS,
  parseRetainedMetricsDto,
  type RetainedMetrics,
} from "@shared/retained-metrics";

const cell = (value: string | number | null) => {
  const text = value === null ? "" : String(value);
  // Spreadsheet formula protection before RFC 4180 quoting. All strings are fixed or parsed DTO fields.
  const safe = /^[\t\r\n ]*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};
export function retainedMetricsCsv(value: RetainedMetrics): string {
  const data = parseRetainedMetricsDto(value, value.interval);
  const rows: (string | number | null)[][] = [
    [
      "schemaVersion",
      "generatedAt",
      "scope",
      "operatorRole",
      "ageBand",
      "ageEligibility",
      "windowFromInclusive",
      "windowToExclusive",
      "timeZone",
      "bucket",
      "recordType",
      "metric",
      "availability",
      "value",
      "bucketFromInclusive",
      "bucketToExclusive",
      "definition",
      "unavailableReason",
    ],
  ];
  const prefix = [
    data.schemaVersion,
    data.generatedAt,
    data.scope.kind,
    data.scope.operatorRole,
    data.scope.ageBand,
    data.scope.ageEligibility,
    data.interval.from,
    data.interval.to,
    data.interval.timeZone,
    data.interval.bucket,
  ];
  for (const key of RETAINED_METRIC_KEYS)
    rows.push([
      ...prefix,
      "retained-total",
      key,
      data.metrics[key].status,
      data.metrics[key].value,
      null,
      null,
      data.definitions[key],
      data.unavailableReason,
    ]);
  for (const bucket of data.buckets)
    for (const key of ["publicCircles", "publicPosts"] as const)
      rows.push([
        ...prefix,
        "retained-created",
        key,
        bucket[key] === null ? "unavailable" : "measured",
        bucket[key],
        bucket.from,
        bucket.to,
        `${data.definitions[key]} Bucket counts rows still retained at generatedAt whose creation time falls in [bucketFromInclusive,bucketToExclusive).`,
        data.unavailableReason,
      ]);
  return rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
export function downloadRetainedMetricsCsv(data: RetainedMetrics): void {
  const url = URL.createObjectURL(
    new Blob([retainedMetricsCsv(data)], { type: "text/csv;charset=utf-8" })
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `circles-public-retained-${data.interval.from.slice(0, 10)}-${data.interval.to.slice(0, 10)}.csv`;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}
