import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { registerAdminRoutes } from "./routes";

async function withServer(
  run: (origin: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app);
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Test server did not bind");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

afterEach(() => vi.unstubAllEnvs());

describe("admin REST route contract", () => {
  it("exposes only public-safe configuration status with no-store", async () => {
    vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", "");
    await withServer(async origin => {
      const response = await fetch(`${origin}/api/admin/status`);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        configured: false,
        message:
          "Live administration is not available. The isolated demo remains available.",
      });
    });
  });

  it("does not reveal which database setting is missing or invalid", async () => {
    for (const url of [
      "",
      "not-a-url",
      "postgres://postgres:secret@db.example/postgres",
    ]) {
      vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", url);
      await withServer(async origin => {
        const body = JSON.stringify(
          await (await fetch(`${origin}/api/admin/status`)).json()
        );
        expect(body).not.toMatch(
          /credential|invalid|database|secret|postgres/i
        );
      });
    }
  });

  it("rejects an unauthenticated session without initializing a database connection", async () => {
    vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", "");
    await withServer(async origin => {
      const response = await fetch(`${origin}/api/admin/session`);
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        error: "Administrative authentication is required",
      });
    });
  });

  it("requires origin, JSON and the custom header before accepting an action body", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.test");
    await withServer(async origin => {
      const rejected = await fetch(`${origin}/api/admin/action`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "stream.end",
          id: "1",
          note: "Stop",
          requestId: "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260",
        }),
      });
      expect(rejected.status).toBe(403);

      const acceptedGate = await fetch(`${origin}/api/admin/action`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://admin.example.test",
          "x-circles-admin": "1",
          "x-request-id": "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260",
        },
        body: JSON.stringify({ type: "stream.end", id: "1", note: "Stop" }),
      });
      expect(acceptedGate.status).toBe(410);
      expect(acceptedGate.headers.get("access-control-allow-origin")).toBe(
        "https://admin.example.test"
      );

      const retiredReport = await fetch(`${origin}/api/admin/action`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://admin.example.test",
          "x-circles-admin": "1",
          "x-request-id": "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260",
        },
        body: JSON.stringify({
          type: "report.resolve",
          id: "1",
          value: "resolved",
          note: "Legacy route must retire before authentication",
        }),
      });
      expect(retiredReport.status).toBe(410);
      await expect(retiredReport.json()).resolves.toMatchObject({
        error: expect.stringContaining("Legacy report resolution"),
      });
    });
  });

  it("protects the dedicated admin logout endpoint with the same origin and header gate", async () => {
    vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.test");
    await withServer(async origin => {
      const response = await fetch(`${origin}/api/admin/logout`, {
        method: "POST",
      });
      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
    });
  });
});
