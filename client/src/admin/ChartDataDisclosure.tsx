// Author: Grok
import * as React from "react";
import type { AnalyticsPoint } from "@shared/admin";

export type ChartMetric = Exclude<keyof AnalyticsPoint, "date">;

const metricLabels: Record<ChartMetric, string> = {
  users: "Member records",
  posts: "Post records",
  circles: "Circle records",
  engagement: "Likes recorded",
  reports: "Report records",
};

export interface ChartDataDisclosureProps {
  id: string;
  title: string;
  points: readonly AnalyticsPoint[];
  metrics: readonly ChartMetric[];
  periodLabel: string;
}

/**
 * A semantic alternative to a visual chart. Values and day labels are rendered
 * directly from the points passed to the chart; no aggregate is created here.
 */
export function ChartDataDisclosure({
  id,
  title,
  points,
  metrics,
  periodLabel,
}: ChartDataDisclosureProps) {
  return (
    <details className="chart-data-disclosure" id={id}>
      <summary>View {title.toLocaleLowerCase()} chart data as a table</summary>
      <div className="table-wrap">
        <table className="data-table compact">
          <caption>
            {title} chart data for {periodLabel}. Daily date labels match the
            selected chart data.
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              {metrics.map(metric => (
                <th scope="col" key={metric}>
                  {metricLabels[metric]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map(point => (
              <tr key={point.date}>
                <td>{point.date}</td>
                {metrics.map(metric => (
                  <td key={metric}>{point[metric]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
