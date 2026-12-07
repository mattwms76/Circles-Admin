// Author: Grok
import express from "express";
import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({ authenticate: vi.fn(), pool: vi.fn() }));
vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class AdminAuthenticationError extends Error {},
  sdk: {
    authenticateAdminRequest: spies.authenticate,
    revokeRequestSessions: vi.fn(),
  },
}));
vi.mock("../db", async importOriginal => ({
  ...(await importOriginal<typeof import("../db")>()),
  getAdminPool: spies.pool,
}));
import { registerAdminRoutes } from "./routes";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv(
    "CIRCLES_ADMIN_FRONTEND_ORIGIN",
    "https://phase01.example.invalid"
  );
  vi.stubEnv("CIRCLES_ADMIN_ENFORCEMENT_READY", "true");
});

afterEach(() => vi.unstubAllEnvs());

async function fixture(fn: (base: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture address unavailable");
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

const headers = {
  "Content-Type": "application/json",
  Origin: "https://phase01.example.invalid",
  "X-Circles-Admin": "1",
};

describe("Phase 1 retired HTTP actions", () => {
  it.each([
    "user.status",
    "user.verify",
    "circle.status",
    "post.status",
    "report.resolve",
    "stream.end",
  ])(
    "rejects top-level and envelope %s without auth/pool selection",
    async type =>
      fixture(async base => {
        for (const body of [
          { type },
          { action: { type }, requestId: "malformed-on-purpose" },
        ]) {
          const response = await fetch(`${base}/api/admin/action`, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          });
          expect(response.status).toBe(410);
          expect(response.headers.get("cache-control")).toBe("no-store");
          expect(await response.json()).toMatchObject({
            error: expect.stringContaining("unavailable"),
          });
        }
        expect(spies.authenticate).not.toHaveBeenCalled();
        expect(spies.pool).not.toHaveBeenCalled();
      })
  );

  it("keeps the exact-origin/header gate before retirement", async () =>
    fixture(async base => {
      const response = await fetch(`${base}/api/admin/action`, {
        method: "POST",
        headers: { ...headers, Origin: "https://foreign.example.invalid" },
        body: JSON.stringify({ type: "post.status" }),
      });
      expect(response.status).toBe(403);
      expect(spies.authenticate).not.toHaveBeenCalled();
      expect(spies.pool).not.toHaveBeenCalled();
    }));
});
