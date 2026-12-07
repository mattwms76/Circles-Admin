// Author: Grok
import express, { type Express } from "express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { registerAdminRoutes } from "../admin/routes";
import { registerRequestBodyMiddleware } from "./request-body";
import {
  createDeploymentReadinessProbe,
  registerDeploymentReadinessRoute,
} from "../admin/deployment-readiness";
import { getAdminPool } from "../db";
import { getAdminConfigurationStatus } from "../admin/config";
import { createAuthAdmissionGate } from "./rate-limit";
import { createHttpSecurityHeaders } from "./http-security";
import { registerCspReportRoute } from "./csp-report";

export type ConfigureAppOptions = {
  authAdmissionGate?: ReturnType<typeof createAuthAdmissionGate>;
};

/**
 * Creates and configures the Express app with all middleware and routes.
 * Exported for testing to verify actual route registration and admission controls.
 */
export function createConfiguredApp(
  options: ConfigureAppOptions = {}
): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(createHttpSecurityHeaders());
  const authAdmission = options.authAdmissionGate ?? createAuthAdmissionGate();
  // Mount before body parsing and route-level validation so malformed or
  // cross-origin requests cannot force unbounded concurrent auth work.
  app.use("/api/admin/supabase/session", authAdmission.middleware);
  app.use("/api/admin/supabase/verify", authAdmission.middleware);
  app.use("/api/oauth/callback", authAdmission.middleware);
  app.use("/api/auth/session", authAdmission.middleware);
  // Public diagnostics get their own pre-parser admission and small parser.
  registerCspReportRoute(app);
  registerRequestBodyMiddleware(app);
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/api/health", (_req, res) =>
    res.json({ status: "ok", service: "circles-admin" })
  );
  registerDeploymentReadinessRoute(
    app,
    createDeploymentReadinessProbe({
      configuration: getAdminConfigurationStatus,
      pool: getAdminPool,
      emit: event => {
        if (event.result !== "ready")
          console.warn("Circles admin readiness:", JSON.stringify(event));
      },
    })
  );
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  registerAdminRoutes(app);
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "API endpoint not found" })
  );
  return app;
}
