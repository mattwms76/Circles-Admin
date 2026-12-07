// Author: Grok
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  parseRetainedMetricsDto,
  type RetainedMetrics,
} from "../../shared/retained-metrics";
import { RetainedMetricsData } from "../../client/src/pages/admin/RetainedMetricsPanel";
import { retainedMetricsCsv } from "../../client/src/admin/retained-metrics-csv";

const input = process.env.G08_RENDER_EVIDENCE;
if (
  !input ||
  resolve(input) !== input ||
  !input.startsWith("/home/ubuntu/circles-cross-app/G08/pg17-run")
)
  throw new Error("An exact owned local G08 evidence path is required");
for (const kind of ["measured", "unavailable"] as const) {
  const value = JSON.parse(
    readFileSync(`${input}/${kind}-dto.json`, "utf8")
  ) as RetainedMetrics;
  const data = parseRetainedMetricsDto(value, value.interval);
  const html = renderToStaticMarkup(
    createElement(RetainedMetricsData, { data })
  );
  const document = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>G08 ${kind} SQL DTO display proof</title></head><body><main><h1>Public-directory retained metrics</h1><p>Static React display proof from synthetic actual PostgreSQL SQL/service DTO; not HTTP, browser, native or deployment acceptance.</p><p>UTC [${data.interval.from}, ${data.interval.to})</p>${html}</main></body></html>\n`;
  writeFileSync(`${input}/rendered-${kind}.html`, document);
  writeFileSync(`${input}/export-${kind}.csv`, retainedMetricsCsv(data));
  console.log(
    `PASS actual ${kind} SQL DTO → shared parser → production React display + production CSV export`
  );
}
