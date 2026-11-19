import type { Express } from "express";
import { registerAuthRoutes } from "./routes-auth";
import { registerReadRoutes } from "./routes-read";
import { registerWriteRoutes } from "./routes-write";
import { applyAllowedOrigin } from "./routes-support";

/**
 * Registers only the standalone REST surface. Parent server startup owns
 * mounting this function. Routes live in routes-auth / routes-read /
 * routes-write; shared helpers in routes-support.
 */
export function registerAdminRoutes(app: Express): void {
  app.options(
    [
      "/api/admin/action",
      "/api/admin/native-action",
      "/api/admin/supabase/session",
      "/api/admin/audit/export",
      "/api/admin/sessions/revoke-others",
      "/api/admin/review-handoffs",
    ],
    (req, res) => {
      if (!applyAllowedOrigin(req, res)) {
        res.sendStatus(403);
        return;
      }
      res.set(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-Circles-Admin, X-Request-Id"
      );
      res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.status(204).end();
    }
  );

  registerAuthRoutes(app);
  registerReadRoutes(app);
  registerWriteRoutes(app);
}
