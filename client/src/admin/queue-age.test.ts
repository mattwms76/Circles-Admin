// Author: Grok
import { describe, expect, it } from "vitest";
import {
  QUEUE_ATTENTION_MS,
  formatQueueAge,
  summariseQueueAge,
} from "./queue-age";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("queue age summary", () => {
  it("places each report in exactly one age bucket", () => {
    const summary = summariseQueueAge(
      [
        ago(HOUR),
        ago(DAY - 1),
        ago(DAY),
        ago(2 * DAY),
        ago(3 * DAY),
        ago(6 * DAY),
        ago(7 * DAY),
        ago(30 * DAY),
      ],
      NOW
    );
    expect(summary.buckets.map(bucket => bucket.count)).toEqual([2, 2, 2, 2]);
    expect(summary.oldestMs).toBe(30 * DAY);
  });

  it("flags reports at or beyond the attention threshold", () => {
    const summary = summariseQueueAge(
      [ago(QUEUE_ATTENTION_MS - 1), ago(QUEUE_ATTENTION_MS), ago(10 * DAY)],
      NOW
    );
    expect(summary.attention).toBe(2);
  });

  it("never treats an unreadable timestamp as fresh", () => {
    const summary = summariseQueueAge(["", "not a date", ago(HOUR)], NOW);
    expect(summary.unreadable).toBe(2);
    expect(summary.buckets.reduce((sum, b) => sum + b.count, 0)).toBe(1);
  });

  it("clamps a future timestamp to zero age and handles an empty queue", () => {
    const future = summariseQueueAge([ago(-HOUR)], NOW);
    expect(future.oldestMs).toBe(0);
    expect(future.buckets[0]!.count).toBe(1);
    const empty = summariseQueueAge([], NOW);
    expect(empty.oldestMs).toBeNull();
    expect(empty.attention).toBe(0);
  });

  it("words ages by their largest whole unit", () => {
    expect(formatQueueAge(10 * 60_000)).toBe("under 1 hour");
    expect(formatQueueAge(HOUR)).toBe("1 hour");
    expect(formatQueueAge(5 * HOUR)).toBe("5 hours");
    expect(formatQueueAge(DAY)).toBe("1 day");
    expect(formatQueueAge(9 * DAY + 3 * HOUR)).toBe("9 days");
  });
});
