// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { registerAdminRoutes } from "./routes";

async function withServer(work: (base: string) => Promise<void>) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  registerAdminRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string")
    throw new Error("Synthetic HTTP listener missing");
  try {
    await work(`http://127.0.0.1:${addr.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

afterEach(() => vi.unstubAllEnvs());

describe("enhancement endpoint security", () => {
  const readers = [
    "/api/admin/sessions",
    "/api/admin/review-handoffs?circleId=10",
  ];
  const writers = [
    "/api/admin/audit/export",
    "/api/admin/sessions/revoke-others",
    "/api/admin/review-handoffs",
  ];
  it.each(readers)(
    "%s requires signed authentication without creating a live database connection",
    async path => {
      vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", "");
      await withServer(async base => {
        const response = await fetch(base + path);
        expect(response.status).toBe(401);
        expect(response.headers.get("cache-control")).toBe("no-store");
        const payload = await response.json();
        expect(payload).toEqual({
          error: "Administrative authentication is required",
        });
      });
    }
  );
  it.each(writers)(
    "%s rejects cross-origin/missing-header writes before any auth or SQL",
    async path => {
      vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", "");
      vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.test");
      await withServer(async base => {
        const rejectedHeaders: Record<string, string>[] = [
          { "content-type": "application/json" },
          {
            "content-type": "application/json",
            origin: "https://evil.example.test",
            "x-circles-admin": "1",
          },
          {
            "content-type": "application/json",
            origin: "https://admin.example.test",
          },
        ];
        for (const headers of rejectedHeaders) {
          const response = await fetch(base + path, {
            method: "POST",
            headers,
            body: "{}",
          });
          expect(response.status).toBe(403);
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
      });
    }
  );
  it.each(writers)(
    "%s accepts only the CSRF gate, not authentication by a caller-supplied actor",
    async path => {
      vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", "");
      vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.test");
      await withServer(async base => {
        const response = await fetch(base + path, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://admin.example.test",
            "x-circles-admin": "1",
          },
          body: JSON.stringify({
            operatorId: "10000000-0000-4000-8000-000000000001",
            role: "owner",
          }),
        });
        expect(response.status).toBe(401);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.get("access-control-allow-origin")).toBe(
          "https://admin.example.test"
        );
      });
    }
  );
});
