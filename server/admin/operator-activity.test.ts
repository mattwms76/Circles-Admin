// Author: Grok
import { describe, expect, it } from "vitest";
import { OPERATOR_ACTIVE_THROTTLE_MS, markOperatorActive } from "./store";
import type { AdminQueryClient } from "./types";

function client(behaviour: { throws?: boolean } = {}) {
  const calls: { sql: string; values?: readonly unknown[] }[] = [];
  return {
    calls,
    client: {
      query: async (sql: string, values?: readonly unknown[]) => {
        calls.push({ sql, values });
        if (behaviour.throws) throw new Error("lock timeout");
        return { rows: [] };
      },
    } as unknown as AdminQueryClient,
  };
}

describe("operator activity marker", () => {
  it("writes at most once per throttle window", async () => {
    const { client: c, calls } = client();
    await markOperatorActive(c, "op-1");
    const update = calls[0];
    // The predicate is in SQL, so a second request inside the window is a no-op
    // write rather than a lock held for the whole request.
    expect(update?.sql).toContain(
      "last_active_at < $2::timestamptz - $3::interval"
    );
    expect(update?.values?.[2]).toBe(
      `${OPERATOR_ACTIVE_THROTTLE_MS} milliseconds`
    );
  });

  it("never fails authentication when the write fails", async () => {
    const { client: c } = client({ throws: true });
    await expect(markOperatorActive(c, "op-1")).resolves.toBeUndefined();
  });
});
