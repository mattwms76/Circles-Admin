import { type Express } from "express";
import { loadAdminSnapshot } from "./service";
import { loadAuditControlPage, loadTeamControlPage } from "./control-pages";
import { sourceParityStatus, loadDataPage } from "./parity-service";
import { loadSessionPosture } from "./session-controls";
import { loadReviewHandoffs } from "./review-handoffs";
import { decorateSourceParity } from "./schema-drift";
import { noStore, withActorAndPool } from "./routes-support";

/** Authenticated read routes: snapshot, source schema/data, team, audit, sessions, review handoffs, readiness. */
export function registerReadRoutes(app: Express): void {
  app.get(
    "/api/admin/snapshot",
    withActorAndPool(async ({ actor, pool, res }) => {
      const snapshot = await loadAdminSnapshot(pool, {
        id: actor.id,
        name: actor.name,
        role: actor.role,
        openId: actor.openId,
        operatorId: actor.operatorId,
        isPlatformAdmin: actor.isPlatformAdmin,
        sessionFingerprint: actor.sessionFingerprint,
      });
      noStore(res).json(snapshot);
    })
  );

  app.get(
    "/api/admin/schema",
    withActorAndPool(async ({ actor, pool, res }) => {
      noStore(res).json(
        decorateSourceParity(await sourceParityStatus(pool, actor))
      );
    })
  );

  app.get(
    "/api/admin/data",
    withActorAndPool(async ({ actor, pool, req, res }) => {
      noStore(res).json(await loadDataPage(pool, actor, req.query));
    })
  );

  app.get(
    "/api/admin/team",
    withActorAndPool(async ({ actor, pool, req, res }) => {
      noStore(res).json(await loadTeamControlPage(pool, actor, req.query));
    })
  );

  app.get(
    "/api/admin/audit",
    withActorAndPool(async ({ actor, pool, req, res }) => {
      noStore(res).json(await loadAuditControlPage(pool, actor, req.query));
    })
  );

  app.get(
    "/api/admin/sessions",
    withActorAndPool(async ({ actor, pool, req, res }) => {
      noStore(res).json(await loadSessionPosture(pool, actor, req.query));
    })
  );

  app.get(
    "/api/admin/review-handoffs",
    withActorAndPool(async ({ actor, pool, req, res }) => {
      noStore(res).json(await loadReviewHandoffs(pool, actor, req.query));
    })
  );

  app.get(
    "/api/admin/readiness",
    withActorAndPool(async ({ actor, pool, res }) => {
      const readiness = await sourceParityStatus(pool, actor);
      noStore(res)
        .status(readiness.ready ? 200 : 503)
        .json(decorateSourceParity(readiness));
    })
  );
}
