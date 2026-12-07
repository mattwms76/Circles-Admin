// Author: Grok
import express from "express";
import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDeploymentReadinessProbe,
  registerDeploymentReadinessRoute,
  type ReadinessEvent,
} from "./deployment-readiness";

afterEach(() => vi.useRealTimers());

describe("deployment readiness", () => {
  it.each(["missing", "malformed"])(
    "fails %s configuration closed without obtaining a pool",
    async mode => {
      const pool = vi.fn();
      const configuration = () => {
        if (mode === "malformed") throw new Error("postgres://secret.invalid");
        return { configured: false };
      };
      expect(
        await createDeploymentReadinessProbe({ configuration, pool })()
      ).toEqual({ ready: false });
      expect(pool).not.toHaveBeenCalled();
    }
  );

  it("coalesces concurrent probes and caches only structural connectivity", async () => {
    let now = 10;
    let finish!: (value: { rows: Array<{ ready: number }> }) => void;
    const query = vi.fn(
      () =>
        new Promise<{ rows: Array<{ ready: number }> }>(resolve => {
          finish = resolve;
        })
    );
    const probe = createDeploymentReadinessProbe({
      configuration: () => ({ configured: true }),
      pool: () => ({ query }),
      now: () => now,
      cacheMs: 100,
    });
    const first = probe();
    const second = probe();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith({
      text: "SELECT 1 AS ready",
      query_timeout: 1000,
    });
    finish({ rows: [{ ready: 1 }] });
    expect(await first).toEqual({ ready: true });
    expect(await second).toEqual({ ready: true });
    expect(await probe()).toEqual({ ready: true });
    expect(query).toHaveBeenCalledTimes(1);
    now = 111;
    const next = probe();
    finish({ rows: [{ ready: 1 }] });
    expect(await next).toEqual({ ready: true });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("does not reuse cached success when configuration is removed", async () => {
    let configured = true;
    const query = vi.fn(async () => ({ rows: [{ ready: 1 }] }));
    const probe = createDeploymentReadinessProbe({
      configuration: () => ({ configured }),
      pool: () => ({ query }),
    });
    expect(await probe()).toEqual({ ready: true });
    configured = false;
    expect(await probe()).toEqual({ ready: false });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("bounds a stalled query and safely handles its late rejection", async () => {
    vi.useFakeTimers();
    const events: ReadinessEvent[] = [];
    let reject!: (error: Error) => void;
    const probe = createDeploymentReadinessProbe({
      configuration: () => ({ configured: true }),
      pool: () => ({
        query: () =>
          new Promise((_resolve, fail) => {
            reject = fail;
          }),
      }),
      timeoutMs: 100,
      emit: event => events.push(event),
    });
    const pending = probe();
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toEqual({ ready: false });
    reject(new Error("secret in delayed driver failure"));
    await Promise.resolve();
    expect(events).toEqual([
      {
        category: "deployment-readiness",
        result: "unavailable",
        errorClass: "timeout",
      },
    ]);
  });

  it("reports only approved category/SQLSTATE, never raw error fields", async () => {
    const events: ReadinessEvent[] = [];
    const error = Object.assign(
      new Error("password, DSN, SQL and account details"),
      {
        code: "42501",
        name: "secret-provider-subject",
        detail: "bearer: secret",
      }
    );
    const probe = createDeploymentReadinessProbe({
      configuration: () => ({ configured: true }),
      pool: () => ({
        query: async () => {
          throw error;
        },
      }),
      emit: event => events.push(event),
    });
    expect(await probe()).toEqual({ ready: false });
    expect(events).toEqual([
      {
        category: "deployment-readiness",
        result: "unavailable",
        errorClass: "database",
        sqlState: "42501",
      },
    ]);
    expect(JSON.stringify(events)).not.toMatch(
      /secret|password|DSN|bearer|account/i
    );
  });

  it("ignores malicious error codes and sink failures", async () => {
    const probe = createDeploymentReadinessProbe({
      configuration: () => ({ configured: true }),
      pool: () => ({
        query: async () => {
          throw { code: "postgres://user:secret@host" };
        },
      }),
      emit: () => {
        throw new Error("telemetry failure");
      },
    });
    expect(await probe()).toEqual({ ready: false });
  });

  it("rejects unexpected query results", async () => {
    const probe = createDeploymentReadinessProbe({
      configuration: () => ({ configured: true }),
      pool: () => ({ query: async () => ({ rows: [{ ready: "1" }] }) }),
    });
    expect(await probe()).toEqual({ ready: false });
  });

  it("keeps HTTP liveness green and readiness 503/no-store when unconfigured", async () => {
    const app = express();
    app.get("/api/health", (_request, response) =>
      response.json({ status: "ok" })
    );
    registerDeploymentReadinessRoute(app, async () => ({ ready: false }));
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Fixture address unavailable");
    const base = `http://127.0.0.1:${address.port}`;
    try {
      expect((await fetch(`${base}/api/health`)).status).toBe(200);
      const ready = await fetch(`${base}/api/ready`);
      expect(ready.status).toBe(503);
      expect(ready.headers.get("cache-control")).toBe("no-store");
      expect(await ready.json()).toEqual({ ready: false });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close(error => (error ? reject(error) : resolve()))
      );
    }
  });
});
