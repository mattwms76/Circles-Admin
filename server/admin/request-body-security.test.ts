// Author: Grok
import express from "express";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { registerRequestBodyMiddleware } from "../_core/request-body";

async function withParser(
  run: (origin: string, handled: () => number) => Promise<void>
): Promise<void> {
  const app = express();
  let requestsHandled = 0;
  registerRequestBodyMiddleware(app);
  app.post("/fixture", (req, res) => {
    requestsHandled += 1;
    res.json({ body: req.body });
  });
  const listener = await new Promise<ReturnType<typeof app.listen>>(resolve => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
  const address = listener.address();
  if (!address || typeof address === "string")
    throw new Error("No fixture listener");
  try {
    await run(`http://127.0.0.1:${address.port}`, () => requestsHandled);
  } finally {
    listener.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      listener.close(error => (error ? reject(error) : resolve()))
    );
  }
}

describe("bounded uncompressed request-body policy", () => {
  it("continues to parse ordinary JSON without changing values", async () => {
    await withParser(async (origin, handled) => {
      const response = await fetch(`${origin}/fixture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fixture: "ordinary", enabled: false }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        body: { fixture: "ordinary", enabled: false },
      });
      expect(handled()).toBe(1);
    });
  });

  it("continues to parse uncompressed URL-encoded forms", async () => {
    await withParser(async origin => {
      const response = await fetch(`${origin}/fixture`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "fixture=ordinary&nested%5Bvalue%5D=ok",
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        body: { fixture: "ordinary", nested: { value: "ok" } },
      });
    });
  });

  for (const contentType of [
    "application/json",
    "application/x-www-form-urlencoded",
  ]) {
    it(`rejects encoded ${contentType} before routing without decoder creation`, async () => {
      await withParser(async (origin, handled) => {
        const frame = gzipSync(
          contentType === "application/json"
            ? '{"fixture":"encoded"}'
            : "fixture=encoded"
        );
        // Exercise the advisory shape only on this disposable local fixture.
        const body = new Uint8Array(
          Buffer.concat([frame, Buffer.from("invalid trailing bytes")])
        );
        const response = await fetch(`${origin}/fixture`, {
          method: "POST",
          headers: { "Content-Type": contentType, "Content-Encoding": "gzip" },
          body,
        });
        expect(response.status).toBe(415);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(await response.json()).toEqual({
          error: "Unsupported request encoding",
        });
        expect(handled()).toBe(0);
        const health = await fetch(`${origin}/fixture`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        expect(health.status).toBe(200);
      });
    });
  }

  it("keeps oversized bodies bounded and failures sanitized", async () => {
    await withParser(async (origin, handled) => {
      const response = await fetch(`${origin}/fixture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fixture: "x".repeat(1024 * 1024 + 1) }),
      });
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({
        error: "Request body is too large",
      });
      expect(handled()).toBe(0);
    });
  });

  it("rejects malformed JSON without reflecting body or stack", async () => {
    await withParser(async (origin, handled) => {
      const response = await fetch(`${origin}/fixture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"fixture": secret',
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid request body" });
      expect(handled()).toBe(0);
    });
  });
});
