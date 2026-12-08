import type { Express, Request, Response } from "express";
import type { AdminIdentity, AdminTransactionalPool } from "../types";
import { AdminDatabaseUnavailableError } from "../../db";
import { listNotes, addNote } from "./notes";
import { listReasonTemplates, saveReasonTemplate } from "./reasons";
import {
  listWatchlist,
  removeWatchlistTerm,
  saveWatchlistTerm,
} from "./watchlist";
import {
  createAnnouncement,
  listAnnouncements,
  withdrawAnnouncement,
} from "./announcements";
import { loadPreferences, updatePreferences } from "./preferences";
import {
  listAppealReviews,
  parsePostIds,
  readPostAppealStatus,
  submitAppealReview,
} from "./appeals";
import { loadUserStrikes } from "./strikes";
import { loadReviewerWorkload } from "./workload";
import { sendSafetyDigest } from "./digest";

/**
 * The shared request machinery lives in server/admin/routes.ts. It is passed in,
 * not copied, so a workflow route can never carry a weaker origin check, budget or
 * error mapping than every other write path.
 */
export interface WorkflowRouteKit {
  actorFor(req: Request): Promise<AdminIdentity>;
  getPool(): AdminTransactionalPool | null;
  /** True when the origin, custom header and JSON content type all check out. */
  requestIsSafe(req: Request, res: Response): boolean;
  /** Spends one unit of the actor's write budget; false when it already responded. */
  spendBudget(req: Request, res: Response, actor: AdminIdentity): boolean;
  fail(req: Request, res: Response, error: unknown): void;
  noStore(res: Response): Response;
}

type Handler = (
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  req: Request
) => Promise<unknown>;

export function registerWorkflowRoutes(app: Express, kit: WorkflowRouteKit) {
  const base = "/api/admin/workflow";

  function read(path: string, handler: Handler) {
    app.get(`${base}/${path}`, async (req, res) => {
      try {
        const actor = await kit.actorFor(req);
        const pool = kit.getPool();
        if (!pool) throw new AdminDatabaseUnavailableError();
        kit.noStore(res).json(await handler(pool, actor, req));
      } catch (error) {
        kit.fail(req, res, error);
      }
    });
  }

  function write(path: string, handler: Handler, status = 200) {
    app.post(`${base}/${path}`, async (req, res) => {
      if (!kit.requestIsSafe(req, res)) {
        kit
          .noStore(res)
          .status(403)
          .json({ error: "Administrative request was not accepted" });
        return;
      }
      try {
        const actor = await kit.actorFor(req);
        if (!kit.spendBudget(req, res, actor)) return;
        const pool = kit.getPool();
        if (!pool) throw new AdminDatabaseUnavailableError();
        kit
          .noStore(res)
          .status(status)
          .json(await handler(pool, actor, req));
      } catch (error) {
        kit.fail(req, res, error);
      }
    });
  }

  const idOf = (req: Request) => (req.body as { id?: unknown } | undefined)?.id;

  read("notes", async (pool, actor, req) => ({
    notes: await listNotes(pool, actor, req.query.kind, req.query.id),
  }));
  write(
    "notes",
    async (pool, actor, req) => addNote(pool, actor, req.body),
    201
  );

  read("reasons", async (pool, actor) => ({
    reasons: await listReasonTemplates(pool, actor),
  }));
  write("reasons", (pool, actor, req) =>
    saveReasonTemplate(pool, actor, req.body)
  );

  read("watchlist", async (pool, actor) => ({
    terms: await listWatchlist(pool, actor),
  }));
  write("watchlist", (pool, actor, req) =>
    saveWatchlistTerm(pool, actor, req.body)
  );
  write("watchlist/remove", async (pool, actor, req) => {
    await removeWatchlistTerm(pool, actor, idOf(req));
    return { removed: true };
  });

  read("announcements", async (pool, actor) => ({
    announcements: await listAnnouncements(pool, actor),
  }));
  write(
    "announcements",
    (pool, actor, req) => createAnnouncement(pool, actor, req.body),
    201
  );
  write("announcements/withdraw", async (pool, actor, req) => {
    await withdrawAnnouncement(pool, actor, idOf(req));
    return { withdrawn: true };
  });

  read("preferences", async (pool, actor) => ({
    preferences: await loadPreferences(pool, actor),
  }));
  write("preferences", async (pool, actor, req) => ({
    preferences: await updatePreferences(pool, actor, req.body),
  }));

  read("appeal-status", async (pool, actor, req) =>
    readPostAppealStatus(pool, actor, req.query.postId)
  );
  read("appeal-reviews", async (pool, actor, req) => ({
    reviews: await listAppealReviews(
      pool,
      actor,
      parsePostIds(req.query.postIds)
    ),
  }));
  write(
    "appeal-reviews",
    async (pool, actor, req) => ({
      reviews: await submitAppealReview(pool, actor, req.body),
    }),
    201
  );

  read("strikes", async (pool, actor, req) => ({
    strikes: await loadUserStrikes(pool, actor, req.query.userId),
  }));
  read("workload", (pool, actor) => loadReviewerWorkload(pool, actor));
  write("digest", (pool, actor) => sendSafetyDigest(pool, actor));
}
