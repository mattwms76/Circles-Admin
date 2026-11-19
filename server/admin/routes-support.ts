import type { AdminTransactionalPool } from "./types";
import { type Request, type Response } from "express";
import { getAdminPool, AdminDatabaseUnavailableError } from "../db";
import { isAllowedAdminOrigin } from "./config";
import { AdminAuthenticationError, sdk } from "../_core/sdk";
import { SupabaseAdminAuthenticationError } from "./supabase-auth";
import { AdminServiceError } from "./service";
import { AdminValidationError } from "./validation";

export function noStore(res: Response): Response {
  return res.set("Cache-Control", "no-store");
}

export function applyAllowedOrigin(req: Request, res: Response): boolean {
  const origin = req.get("origin");
  if (!isAllowedAdminOrigin(origin)) return false;
  res.set("Access-Control-Allow-Origin", origin!);
  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Credentials", "true");
  return true;
}

export function actionRequestIsSafe(req: Request, res: Response): boolean {
  if (!applyAllowedOrigin(req, res)) return false;
  if (req.get("x-circles-admin") !== "1") return false;
  if (!req.is("application/json")) return false;
  return true;
}

export function errorResponse(res: Response, error: unknown): void {
  noStore(res);
  if (error instanceof AdminValidationError) {
    res.status(400).json({ error: error.message });
  } else if (error instanceof AdminServiceError) {
    res.status(error.status).json({ error: error.message });
  } else if (
    error instanceof AdminAuthenticationError ||
    error instanceof SupabaseAdminAuthenticationError
  ) {
    res
      .status(401)
      .json({ error: "Administrative authentication is required" });
  } else if (error instanceof AdminDatabaseUnavailableError) {
    res
      .status(503)
      .json({ error: "Administrative service is temporarily unavailable" });
  } else {
    res
      .status(503)
      .json({ error: "Administrative service is temporarily unavailable" });
  }
}

export async function actorFor(req: Request) {
  return sdk.authenticateAdminRequest(req);
}

export function rawActionType(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return undefined;
  const root = body as Record<string, unknown>;
  const action = root.action === undefined ? root : root.action;
  if (!action || typeof action !== "object" || Array.isArray(action))
    return undefined;
  return (action as Record<string, unknown>).type;
}

type PoolRouteContext = {
  actor: Awaited<ReturnType<typeof actorFor>>;
  pool: AdminTransactionalPool;
  req: Request;
  res: Response;
};

/**
 * The shared shape of an authenticated read route: authenticate the caller,
 * require the admin pool, run the handler, and map every failure through
 * errorResponse (so failures are always no-store and never leak detail).
 */
export function withActorAndPool(
  handler: (context: PoolRouteContext) => Promise<void>
): (req: Request, res: Response) => Promise<void> {
  return async (req, res) => {
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      await handler({ actor, pool, req, res });
    } catch (error) {
      errorResponse(res, error);
    }
  };
}
