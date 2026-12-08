import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { registerAdminRoutes } from "../routes";
import { registerWorkflowRoutes, type WorkflowRouteKit } from "./routes";
import { AdminServiceError } from "../service";
import { ACTOR, fakePool } from "./test-pool";

async function serve(
  register: (app: express.Express) => void,
  work: (base: string) => Promise<void>
) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  register(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no listener");
  try {
    await work(`http://127.0.0.1:${addr.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

afterEach(() => vi.unstubAllEnvs());

const readers = [
  "notes?kind=user&id=1",
  "reasons",
  "watchlist",
  "announcements",
  "preferences",
  "appeal-reviews?postIds=1",
  "appeal-status?postId=1",
  "strikes?userId=1",
  "workload",
];
const writers = [
  "notes",
  "reasons",
  "watchlist",
  "watchlist/remove",
  "announcements",
  "announcements/withdraw",
  "preferences",
  "appeal-reviews",
  "digest",
];

describe("workflow endpoints on the real admin app", () => {
  it.each(readers)("GET %s requires authentication", async path => {
    vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", "");
    await serve(registerAdminRoutes, async base => {
      const response = await fetch(`${base}/api/admin/workflow/${path}`);
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
    });
  });

  it.each(writers)(
    "POST %s rejects an unsafe request before auth or SQL",
    async path => {
      vi.stubEnv("CIRCLES_ADMIN_DATABASE_URL", "");
      vi.stubEnv("CIRCLES_ADMIN_FRONTEND_ORIGIN", "https://admin.example.test");
      await serve(registerAdminRoutes, async base => {
        const rejected: Record<string, string>[] = [
          { "content-type": "application/json" },
          {
            "content-type": "application/json",
            origin: "https://evil.example.test",
            "x-circles-admin": "1",
          },
          {
            "content-type": "application/json",
            origin: "https://admin.example.test",
          },
          {
            "content-type": "text/plain",
            origin: "https://admin.example.test",
            "x-circles-admin": "1",
          },
        ];
        for (const headers of rejected) {
          const response = await fetch(`${base}/api/admin/workflow/${path}`, {
            method: "POST",
            headers,
            body: "{}",
          });
          expect(response.status).toBe(403);
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
      });
    }
  );

  it("GET is not accepted as a write and no other verb is routed", async () => {
    await serve(registerAdminRoutes, async base => {
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        const response = await fetch(`${base}/api/admin/workflow/notes`, {
          method,
        });
        expect(response.status).toBe(404);
      }
    });
  });
});

describe("workflow registrar", () => {
  function kit(overrides: Partial<WorkflowRouteKit> = {}) {
    const fake = fakePool("owner", [
      [
        /FROM circles_admin\.reason_templates/,
        {
          rows: [
            {
              id: "t1",
              kind: "removal",
              title: "Spam",
              body: "Spam.",
              active: true,
            },
          ],
        },
      ],
    ]);
    const used: string[] = [];
    const value: WorkflowRouteKit = {
      actorFor: async () => {
        used.push("actor");
        return ACTOR;
      },
      getPool: () => fake.pool,
      requestIsSafe: () => true,
      spendBudget: () => {
        used.push("budget");
        return true;
      },
      fail: (_req, res, error) => {
        res
          .status(
            error instanceof Error && error.message === "unavailable"
              ? 503
              : 500
          )
          .json({ error: "failed" });
      },
      noStore: res => res.set("Cache-Control", "no-store"),
      ...overrides,
    };
    return { value, used, fake };
  }
  const post = (base: string, path: string, body: unknown = {}) =>
    fetch(`${base}/api/admin/workflow/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("serves a read for the authenticated actor and marks it no-store", async () => {
    const { value } = kit();
    await serve(
      app => registerWorkflowRoutes(app, value),
      async base => {
        const response = await fetch(`${base}/api/admin/workflow/reasons`);
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual({
          reasons: [
            {
              id: "t1",
              kind: "removal",
              title: "Spam",
              body: "Spam.",
              active: true,
            },
          ],
        });
      }
    );
  });

  it("checks the request before authenticating or spending budget on an unsafe write", async () => {
    const { value, used, fake } = kit({ requestIsSafe: () => false });
    await serve(
      app => registerWorkflowRoutes(app, value),
      async base => {
        const response = await post(base, "notes", {
          subjectKind: "user",
          subjectId: "1",
          body: "x",
        });
        expect(response.status).toBe(403);
        expect(used).toEqual([]);
        expect(fake.connects()).toBe(0);
      }
    );
  });

  it("stops without touching the database when the budget is spent", async () => {
    const { value, fake } = kit({
      spendBudget: (_req, res) => {
        res.status(429).json({ error: "slow down" });
        return false;
      },
    });
    await serve(
      app => registerWorkflowRoutes(app, value),
      async base => {
        const response = await post(base, "notes", {
          subjectKind: "user",
          subjectId: "1",
          body: "x",
        });
        expect(response.status).toBe(429);
        expect(fake.connects()).toBe(0);
      }
    );
  });

  it("reports an unavailable database through the shared error path", async () => {
    const { value } = kit({ getPool: () => null });
    await serve(
      app => registerWorkflowRoutes(app, value),
      async base => {
        const response = await fetch(`${base}/api/admin/workflow/reasons`);
        expect(response.status).toBe(500);
      }
    );
  });

  it("maps a validation failure to 400 and a created note to 201", async () => {
    const fake = fakePool("owner", [
      [/count\(\*\)/, { rows: [{ total: 0 }] }],
      [
        /WHERE n\.id/,
        {
          rows: [
            {
              id: "n1",
              subject_kind: "user",
              subject_id: "42",
              body: "Called twice",
              author_name: "Olive",
              created_at: new Date("2026-12-07T10:00:00Z"),
            },
          ],
        },
      ],
    ]);
    const { value } = kit({
      getPool: () => fake.pool,
      fail: (_req, res, error) => {
        const status = error instanceof AdminServiceError ? error.status : 500;
        res.status(status).json({ error: "failed" });
      },
    });
    await serve(
      app => registerWorkflowRoutes(app, value),
      async base => {
        const bad = await post(base, "notes", {
          subjectKind: "user",
          subjectId: "0",
          body: "x",
        });
        expect(bad.status).toBe(400);
        const good = await post(base, "notes", {
          subjectKind: "user",
          subjectId: "42",
          body: "Called twice",
        });
        expect(good.status).toBe(201);
        expect(await good.json()).toMatchObject({
          id: "n1",
          authorName: "Olive",
        });
      }
    );
  });
});
