// Author: Grok
import { createServer, request } from "node:http";
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { createAuthAdmissionGate, withAuthAdmissionWork } from "./rate-limit";
import {
  clientAddress,
  createSignInAdmission,
} from "../admin/sign-in-admission";

const proxyEnv = {
  CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "127.0.0.1",
  CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "1",
};
const routes = [
  "/api/admin/supabase/session",
  "/api/oauth/callback",
  "/api/auth/session",
];
async function withServer(
  app: express.Express,
  run: (base: string) => Promise<void>
): Promise<void> {
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No test listener");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}
function attempt(
  base: string,
  client: string,
  valid = false,
  path = routes[0]!
) {
  return fetch(`${base}${path}`, {
    method: path === routes[1] ? "GET" : "POST",
    headers: {
      "x-forwarded-for": client,
      origin: valid
        ? "https://admin.example.test"
        : "https://invalid.example.test",
    },
  });
}

function admissionApp(gate: ReturnType<typeof createAuthAdmissionGate>) {
  const app = express();
  const inner = createSignInAdmission();
  for (const route of routes) app.use(route, gate.middleware);
  for (const route of routes)
    app.all(route, (req, res) => {
      if (req.get("origin") !== "https://admin.example.test") {
        res.status(403).json({ error: "Invalid origin or OAuth state" });
        return;
      }
      // An empty fallback env proves the inner gate reuses the outer decision,
      // rather than accidentally reverting to the shared proxy socket identity.
      const client = clientAddress(req, {});
      const lease = inner(client);
      if (!lease.ok) {
        res.status(429).end();
        return;
      }
      lease.release();
      res.json({ client });
    });
  return app;
}

describe("reviewed proxy admission HTTP contract", () => {
  it("keeps a second client available after ten cheap invalid attempts across all sign-in routes", async () => {
    const gate = createAuthAdmissionGate({ env: proxyEnv });
    await withServer(admissionApp(gate), async base => {
      for (let i = 0; i < 10; i++)
        expect(
          (await attempt(base, "198.51.100.1", false, routes[i % 3])).status
        ).toBe(403);
      const valid = await attempt(base, "198.51.100.2", true);
      expect(valid.status).toBe(200);
      expect(await valid.json()).toEqual({ client: "198.51.100.2" });
    });
    expect(gate.snapshot()).toEqual({ active: 0, trackedPeers: 1 });
  });

  it("enforces genuine per-client quotas without starving another client or partitioning equivalent IPs", async () => {
    const gate = createAuthAdmissionGate({ env: proxyEnv });
    await withServer(admissionApp(gate), async base => {
      for (let i = 0; i < 30; i++)
        expect((await attempt(base, "198.51.100.1")).status).toBe(403);
      expect((await attempt(base, "::ffff:198.51.100.1", true)).status).toBe(
        429
      );
      const valid = await attempt(base, "198.51.100.2", true, routes[2]);
      expect(valid.status).toBe(200);
      expect(await valid.json()).toEqual({ client: "198.51.100.2" });
    });
  });

  it("ignores arbitrary XFF and the legacy trust boolean on untrusted direct sockets", async () => {
    const gate = createAuthAdmissionGate({
      env: { CIRCLES_ADMIN_TRUSTED_PROXY: "true" },
    });
    await withServer(admissionApp(gate), async base => {
      for (let i = 1; i <= 10; i++)
        expect((await attempt(base, `198.51.100.${i}`)).status).toBe(403);
      const refused = await attempt(base, "198.51.100.99", true);
      expect(refused.status).toBe(429);
      expect(refused.headers.get("retry-after")).toBeTruthy();
    });
  });

  it("fails closed for direct-origin access, missing XFF, spoofed extra hops and malformed literal IPs", async () => {
    const trusted = admissionApp(createAuthAdmissionGate({ env: proxyEnv }));
    await withServer(trusted, async base => {
      for (const value of [
        "198.51.100.1, 192.0.2.99",
        "198.51.100.1, 127.0.0.1",
        "999.0.0.1",
        "::1%eth0",
        "....",
      ]) {
        const response = await attempt(base, value, true);
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({
          error: "Authentication request is not admitted",
        });
      }
      expect(
        (await fetch(`${base}${routes[0]}`, { method: "POST" })).status
      ).toBe(403);
      expect((await attempt(base, "198.51.100.1", true)).status).toBe(200);
    });
    const blocked = admissionApp(
      createAuthAdmissionGate({
        env: { ...proxyEnv, CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "127.0.0.2" },
      })
    );
    await withServer(blocked, async base =>
      expect((await attempt(base, "198.51.100.1", true)).status).toBe(403)
    );
  });

  it("accepts only the exact configured multi-hop chain with trusted intermediate IPs", async () => {
    const gate = createAuthAdmissionGate({
      env: {
        CIRCLES_ADMIN_TRUSTED_PROXY_IPS: "127.0.0.1,192.0.2.1",
        CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: "2",
      },
    });
    await withServer(admissionApp(gate), async base => {
      const valid = await attempt(base, "198.51.100.1,192.0.2.1", true);
      expect(valid.status).toBe(200);
      expect(await valid.json()).toEqual({ client: "198.51.100.1" });
      expect(
        (await attempt(base, "198.51.100.1,192.0.2.99", true)).status
      ).toBe(403);
      expect((await attempt(base, "198.51.100.1", true)).status).toBe(403);
    });
  });

  it.each(["proxy", "process"] as const)(
    "retains a larger bounded %s aggregate even when XFF clients vary",
    async kind => {
      const gate = createAuthAdmissionGate({
        env: proxyEnv,
        maxRequestsPerTrustedProxy: kind === "proxy" ? 12 : 300,
        maxRequestsPerWindow: kind === "process" ? 12 : 600,
      });
      await withServer(admissionApp(gate), async base => {
        for (let i = 1; i <= 12; i++)
          expect((await attempt(base, `198.51.100.${i}`, true)).status).toBe(
            200
          );
        const refused = await attempt(base, "198.51.100.99", true);
        expect(refused.status).toBe(429);
        expect(refused.headers.get("retry-after")).toBeTruthy();
      });
      expect(gate.snapshot().active).toBe(0);
    }
  );

  it("caps trusted client tracking, does not evict exhausted windows, and reclaims expiry", async () => {
    let clock = 1_000;
    const gate = createAuthAdmissionGate({
      env: proxyEnv,
      maxTrackedClients: 2,
      maxRequestsPerClient: 1,
      now: () => clock,
    });
    await withServer(admissionApp(gate), async base => {
      expect((await attempt(base, "198.51.100.1", true)).status).toBe(200);
      expect((await attempt(base, "198.51.100.2", true)).status).toBe(200);
      expect((await attempt(base, "198.51.100.3", true)).status).toBe(429);
      expect((await attempt(base, "198.51.100.1", true)).status).toBe(429);
      clock += 60_000;
      expect((await attempt(base, "198.51.100.3", true)).status).toBe(200);
    });
  });

  it("admits legitimate concurrent sign-ins through one proxy while retaining process concurrency", async () => {
    const gate = createAuthAdmissionGate({ env: proxyEnv, maxConcurrent: 2 });
    const app = express();
    const releases: (() => void)[] = [];
    app.use(routes[0]!, gate.middleware);
    app.post(routes[0]!, async (req, res) => {
      const client = clientAddress(req, {});
      await withAuthAdmissionWork(
        res,
        () =>
          new Promise<void>(resolve => {
            releases.push(resolve);
          })
      );
      res.json({ client });
    });
    await withServer(app, async base => {
      const first = attempt(base, "198.51.100.1", true);
      const second = attempt(base, "198.51.100.2", true);
      try {
        await vi.waitFor(() => expect(releases).toHaveLength(2));
        expect(gate.snapshot().active).toBe(2);
        expect((await attempt(base, "198.51.100.3", true)).status).toBe(429);
      } finally {
        releases.forEach(release => release());
      }
      expect(await (await first).json()).toEqual({ client: "198.51.100.1" });
      expect(await (await second).json()).toEqual({ client: "198.51.100.2" });
      expect(gate.snapshot().active).toBe(0);
    });
  });

  it("keeps disconnected trusted-proxy provider work tracked until completion", async () => {
    const gate = createAuthAdmissionGate({ env: proxyEnv, maxConcurrent: 1 });
    const app = express();
    let settle: (() => void) | undefined;
    let closed = false;
    app.use(routes[0]!, gate.middleware);
    app.post(routes[0]!, async (_req, res) => {
      res.once("close", () => {
        closed = true;
      });
      await withAuthAdmissionWork(
        res,
        () =>
          new Promise<void>(resolve => {
            settle = resolve;
          })
      );
      if (!res.destroyed) res.status(204).end();
    });
    await withServer(app, async base => {
      const client = request(new URL(`${base}${routes[0]}`), {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.1" },
      });
      client.on("error", () => undefined);
      client.end();
      try {
        await vi.waitFor(() => expect(settle).toBeTypeOf("function"));
        client.destroy();
        await vi.waitFor(() => expect(closed).toBe(true));
        expect(gate.snapshot().active).toBe(1);
        expect((await attempt(base, "198.51.100.2", true)).status).toBe(429);
      } finally {
        client.destroy();
        settle?.();
      }
      await vi.waitFor(() => expect(gate.snapshot().active).toBe(0));
    });
  });
});
