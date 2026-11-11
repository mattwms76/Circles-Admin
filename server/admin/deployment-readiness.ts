import type { Express } from "express";
import { getAdminPool } from "../db";
import { getAdminConfigurationStatus } from "./config";

export interface ReadinessPool {
  query(input: { text: string; query_timeout: number }): Promise<{
    rows: Array<{ ready?: unknown }>;
  }>;
}

export interface ReadinessEvent {
  category: "deployment-readiness";
  result: "ready" | "unconfigured" | "unavailable";
  errorClass?: "configuration" | "database" | "timeout";
  sqlState?: string;
}

export interface ReadinessDependencies {
  configuration: () => { configured: boolean };
  pool: () => ReadinessPool | null;
  now?: () => number;
  timeoutMs?: number;
  cacheMs?: number;
  emit?: (event: ReadinessEvent) => void;
}

let deploymentDraining = false;

/** Readiness fails closed once process shutdown has started. */
export function markDeploymentDraining(): void {
  deploymentDraining = true;
}

class ReadinessTimeout extends Error {}

function sqlState(error: unknown): string | undefined {
  try {
    if (typeof error !== "object" || error === null || !("code" in error))
      return undefined;
    const value = error.code;
    return typeof value === "string" && /^[0-9A-Z]{5}$/.test(value)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

/** Only a coarse connectivity signal: never an authorization or schema attestation. */
export function createDeploymentReadinessProbe(
  dependencies: ReadinessDependencies = {
    configuration: getAdminConfigurationStatus,
    pool: getAdminPool,
  }
): () => Promise<{ ready: boolean }> {
  const now = dependencies.now ?? Date.now;
  const timeoutMs = dependencies.timeoutMs ?? 1_000;
  const cacheMs = dependencies.cacheMs ?? 2_500;
  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 5_000 ||
    !Number.isFinite(cacheMs) ||
    cacheMs < 0 ||
    cacheMs > 10_000
  ) {
    throw new Error("Invalid readiness timing policy");
  }
  let cached: { ready: boolean; expires: number; configured: boolean } | null =
    null;
  let inFlight: Promise<{ ready: boolean }> | null = null;

  const emit = (event: ReadinessEvent) => {
    try {
      dependencies.emit?.(event);
    } catch {
      // Observability is intentionally unable to change admission behavior.
    }
  };

  async function check(configured: boolean): Promise<{ ready: boolean }> {
    if (!configured) {
      emit({
        category: "deployment-readiness",
        result: "unconfigured",
        errorClass: "configuration",
      });
      return { ready: false };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const pool = dependencies.pool();
      if (!pool) throw new Error("Readiness pool unavailable");
      const query = pool.query({
        text: "SELECT 1 AS ready",
        query_timeout: timeoutMs,
      });
      const result = await Promise.race([
        query,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new ReadinessTimeout()), timeoutMs);
        }),
      ]);
      const ready = result.rows.length === 1 && result.rows[0]?.ready === 1;
      emit({
        category: "deployment-readiness",
        result: ready ? "ready" : "unavailable",
        ...(ready ? {} : { errorClass: "database" as const }),
      });
      return { ready };
    } catch (error) {
      const code = sqlState(error);
      emit({
        category: "deployment-readiness",
        result: "unavailable",
        errorClass: error instanceof ReadinessTimeout ? "timeout" : "database",
        ...(code ? { sqlState: code } : {}),
      });
      return { ready: false };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  return async () => {
    if (deploymentDraining) return { ready: false };
    let configured: boolean;
    try {
      configured = dependencies.configuration().configured === true;
    } catch {
      configured = false;
    }
    if (cached && cached.configured === configured && cached.expires > now()) {
      return { ready: cached.ready };
    }
    // Configuration removal must never reuse an in-flight successful result.
    if (!configured) {
      const result = await check(false);
      cached = { ...result, configured: false, expires: now() + cacheMs };
      return result;
    }
    if (inFlight) return inFlight;
    const pending = check(true).then(result => {
      cached = { ...result, configured: true, expires: now() + cacheMs };
      return result;
    });
    inFlight = pending;
    try {
      return await pending;
    } finally {
      if (inFlight === pending) inFlight = null;
    }
  };
}

import { authIntentReadiness } from "../_core/auth-intent";
import { requireAdminPool } from "./store";

export type OperationalReadiness = {
  ready: boolean;
  connectivityReady: boolean;
  authIntent: { schema: "circles_auth_intent"; version: 1; ready: boolean };
};

/** Separate bounded operational schema gate, not native/application parity attestation. */
export function withAuthIntentReadiness(
  connectivity: () => Promise<{ ready: boolean }>,
  intent: () => Promise<{ ready: boolean }> = () =>
    authIntentReadiness(requireAdminPool())
): () => Promise<OperationalReadiness> {
  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let connectivityReady = false;
    let intentReady = false;
    try {
      const results = await Promise.race([
        Promise.all([connectivity(), intent()]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ReadinessTimeout()), 1000);
        }),
      ]);
      connectivityReady = results[0].ready === true;
      intentReady = results[1].ready === true;
    } catch {
      /* fail closed, never emit raw driver metadata */
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    return {
      ready: connectivityReady && intentReady,
      connectivityReady,
      authIntent: {
        schema: "circles_auth_intent",
        version: 1,
        ready: intentReady,
      },
    };
  };
}

export function registerDeploymentReadinessRoute(
  app: Express,
  probe: () => Promise<{
    ready: boolean;
    connectivityReady?: boolean;
    authIntent?: OperationalReadiness["authIntent"];
  }> = createDeploymentReadinessProbe()
): void {
  app.get("/api/ready", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const result = await probe();
      res.status(result.ready ? 200 : 503).json({
        ready: result.ready === true,
        ...(result.authIntent
          ? {
              connectivityReady: result.connectivityReady === true,
              authIntent: {
                schema: "circles_auth_intent",
                version: 1,
                ready: result.authIntent.ready === true,
              },
            }
          : {}),
      });
    } catch {
      res.status(503).json({ ready: false });
    }
  });
}
