import { type Express } from "express";
import { getAdminPool, AdminDatabaseUnavailableError } from "../db";
import { AdminServiceError, executeAdminAction } from "./service";
import { parseActionRequest } from "./validation";
import { executeNativeAction } from "./parity-service";
import { loadAuditExport } from "./audit-export";
import { revokeOtherSessions } from "./session-controls";
import { isEmptySessionRevocationRequest } from "@shared/enhancements/sessions";
import { updateReviewHandoff } from "./review-handoffs";
import {
  isRetiredLiveAdminActionType,
  retiredLiveAdminActionMessage,
} from "./retired-actions";
import {
  noStore,
  actionRequestIsSafe,
  errorResponse,
  actorFor,
  rawActionType,
} from "./routes-support";

/** State-changing routes. Each checks origin, the X-Circles-Admin header and JSON content type before it authenticates. */
export function registerWriteRoutes(app: Express): void {
  app.post("/api/admin/audit/export", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await loadAuditExport(pool, actor, req.body));
    } catch (error) {
      errorResponse(res, error);
    }
  });

  app.post("/api/admin/sessions/revoke-others", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      if (!isEmptySessionRevocationRequest(req.body))
        throw new AdminServiceError(
          400,
          "Session revocation requires an empty request; callers cannot choose a target"
        );
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await revokeOtherSessions(pool, actor));
    } catch (error) {
      errorResponse(res, error);
    }
  });

  app.post("/api/admin/review-handoffs", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      noStore(res).json(await updateReviewHandoff(pool, actor, req.body));
    } catch (error) {
      errorResponse(res, error);
    }
  });

  app.post("/api/admin/native-action", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actor = await actorFor(req);
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const result = await executeNativeAction(
        pool,
        actor,
        req.body,
        req.get("x-request-id") ?? undefined
      );
      noStore(res)
        .status(result.idempotent ? 200 : 201)
        .json(result);
    } catch (error) {
      errorResponse(res, error);
    }
  });

  app.post("/api/admin/action", async (req, res) => {
    if (!actionRequestIsSafe(req, res)) {
      noStore(res)
        .status(403)
        .json({ error: "Administrative request was not accepted" });
      return;
    }
    try {
      const actionType = rawActionType(req.body);
      if (isRetiredLiveAdminActionType(actionType))
        throw new AdminServiceError(
          410,
          retiredLiveAdminActionMessage(actionType)
        );
      const actor = await actorFor(req);
      const parsed = parseActionRequest(
        req.body,
        req.get("x-request-id") ?? undefined
      );
      const pool = getAdminPool();
      if (!pool) throw new AdminDatabaseUnavailableError();
      const result = await executeAdminAction(
        pool,
        actor,
        parsed.action,
        parsed.requestId
      );
      noStore(res)
        .status(result.idempotent ? 200 : 201)
        .json({ requestId: parsed.requestId, result });
    } catch (error) {
      errorResponse(noStore(res), error);
    }
  });
}
