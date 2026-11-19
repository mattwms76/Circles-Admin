import { describe, expect, it } from "vitest";
import { inTransaction } from "./transaction";
import type { AdminTransactionClient } from "./types";

function poolWith(failOn?: string) {
  const calls: string[] = [];
  let released = 0;
  const client: AdminTransactionClient = {
    async query(sql: string) {
      calls.push(sql);
      if (failOn && sql.startsWith(failOn)) throw new Error(`${failOn} failed`);
      return { rows: [] };
    },
    release() {
      released += 1;
    },
  };
  return {
    pool: { connect: async () => client },
    calls,
    released: () => released,
  };
}

describe("inTransaction", () => {
  it("begins with the requested isolation and timeouts, commits and releases", async () => {
    const { pool, calls, released } = poolWith();
    const value = await inTransaction(
      pool,
      {
        isolation: "SERIALIZABLE",
        statementTimeout: "8s",
        lockTimeout: "5s",
      },
      async client => {
        await client.query("SELECT 1");
        return "done";
      }
    );
    expect(value).toBe("done");
    expect(calls).toEqual([
      "BEGIN ISOLATION LEVEL SERIALIZABLE",
      "SET LOCAL statement_timeout = '8s'",
      "SET LOCAL lock_timeout = '5s'",
      "SELECT 1",
      "COMMIT",
    ]);
    expect(released()).toBe(1);
  });

  it("uses a plain BEGIN when no isolation is given", async () => {
    const { pool, calls } = poolWith();
    await inTransaction(pool, {}, async () => undefined);
    expect(calls).toEqual(["BEGIN", "COMMIT"]);
  });

  it("rolls back, releases and maps the error when the work fails", async () => {
    const { pool, calls, released } = poolWith();
    await expect(
      inTransaction(pool, { mapError: () => new Error("mapped") }, async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("mapped");
    expect(calls).toEqual(["BEGIN", "ROLLBACK"]);
    expect(released()).toBe(1);
  });

  it("does not let a failed rollback hide the original error", async () => {
    const { pool, released } = poolWith("ROLLBACK");
    await expect(
      inTransaction(pool, {}, async () => {
        throw new Error("original");
      })
    ).rejects.toThrow("original");
    expect(released()).toBe(1);
  });

  it("rolls back when the commit itself fails", async () => {
    const { pool, calls } = poolWith("COMMIT");
    await expect(inTransaction(pool, {}, async () => 1)).rejects.toThrow(
      "COMMIT failed"
    );
    expect(calls).toEqual(["BEGIN", "COMMIT", "ROLLBACK"]);
  });
});
