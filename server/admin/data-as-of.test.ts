// Author: Grok
import { describe, expect, it } from "vitest";
import { describeDataAsOf } from "../../client/src/admin/data-as-of";

const fetched = Date.parse("2026-12-01T10:00:00.000Z");

describe("data as of", () => {
  it("shows nothing before any data has been fetched", () => {
    expect(describeDataAsOf(0, fetched, "live")).toBeNull();
  });

  it("states the absolute UTC time, so operators in different zones agree", () => {
    const d = describeDataAsOf(fetched, fetched + 5_000, "live");
    expect(d?.absolute).toBe("2026-12-01 10:00 UTC");
    expect(d?.sentence).toContain("2026-12-01 10:00 UTC");
  });

  it("reads recent data as just now", () => {
    expect(describeDataAsOf(fetched, fetched + 30_000, "live")?.relative).toBe(
      "just now"
    );
  });

  it("reads older data in minutes, then hours", () => {
    expect(
      describeDataAsOf(fetched, fetched + 4 * 60_000, "live")?.relative
    ).toBe("4 min ago");
    expect(
      describeDataAsOf(fetched, fetched + 2 * 3_600_000, "live")?.relative
    ).toBe("2 h ago");
  });

  it("never presents demo data as fetched", () => {
    const d = describeDataAsOf(fetched, fetched + 60_000, "demo");
    expect(d?.sentence).toMatch(/Sample data/);
    expect(d?.sentence).not.toMatch(/Data as of/);
  });
});
