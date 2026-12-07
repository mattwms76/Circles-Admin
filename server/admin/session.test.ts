// Author: Grok
import { describe, expect, it } from "vitest";
import { findDurableAdminSession, fingerprintSessionId } from "./store";
import type { AdminQueryClient, QueryResult } from "./types";

class SessionClient implements AdminQueryClient {
  calls: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];
  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[]
  ): Promise<QueryResult<Row>> {
    this.calls.push({ sql, values });
    return {
      rows: [
        {
          id: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
          name: "Operator",
          email: "operator@example.test",
          open_id: "operator-open-id",
          role: "admin",
          status: "active",
          last_active_at: null,
          expires_at: new Date(Date.now() + 60_000),
          source_user_id: "17",
          source_role: "admin",
        },
      ] as unknown as Row[],
    };
  }
}

describe("durable admin sessions", () => {
  it("hashes a raw JWT session id before persistence", () => {
    const fingerprint = fingerprintSessionId(
      "session-id-that-is-not-stored-directly"
    );
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(fingerprint).not.toContain("session-id");
  });

  it("binds an active durable session to the fingerprint, OpenID, app ID and expiry in one query", async () => {
    const client = new SessionClient();
    const fingerprint = fingerprintSessionId("another-session-id");
    const found = await findDurableAdminSession(client, {
      fingerprint,
      openId: "operator-open-id",
      appId: "admin-project",
      now: new Date(),
    });
    expect(found).toMatchObject({
      id: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
      sourceUserId: "17",
      sourceIsPlatformAdmin: true,
    });
    expect(client.calls[0]?.sql).toContain("s.revoked_at IS NULL");
    expect(client.calls[0]?.sql).toContain("s.expires_at > $4");
    expect(client.calls[0]?.values).toEqual([
      fingerprint,
      "operator-open-id",
      "admin-project",
      expect.any(Date),
    ]);
  });
});
