import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminServiceError } from "../service";
import { withWorkflowTx, MANAGER_ROLES } from "./authority";
import { addNote, listNotes, MAX_NOTES_PER_SUBJECT } from "./notes";
import { saveReasonTemplate } from "./reasons";
import { removeWatchlistTerm, saveWatchlistTerm } from "./watchlist";
import { createAnnouncement, withdrawAnnouncement } from "./announcements";
import { loadPreferences, updatePreferences } from "./preferences";
import {
  parsePostIds,
  readPostAppealStatus,
  submitAppealReview,
} from "./appeals";
import { loadUserStrikes } from "./strikes";
import { loadReviewerWorkload } from "./workload";
import { sendSafetyDigest } from "./digest";
import { ACTOR, fakePool, type FakePool } from "./test-pool";

afterEach(() => vi.unstubAllEnvs());

async function status(work: Promise<unknown>): Promise<number | "ok"> {
  try {
    await work;
    return "ok";
  } catch (error) {
    if (error instanceof AdminServiceError) return error.status;
    throw error;
  }
}

const auditRows = (fake: FakePool) =>
  fake.calls.filter(call => /INSERT INTO circles_admin\.audit/.test(call.sql));

describe("workflow transaction authority", () => {
  it("binds the operator before anything else and commits once", async () => {
    const fake = fakePool("owner");
    await withWorkflowTx(fake.pool, ACTOR, MANAGER_ROLES, async client => {
      await client.query("SELECT 1");
    });
    expect(fake.calls[0].sql).toBe("BEGIN");
    expect(fake.calls[1].sql).toMatch(/set_config/);
    expect(fake.calls[1].params).toEqual([
      "circles_admin.operator_id",
      ACTOR.operatorId,
    ]);
    expect(fake.calls.at(-1)?.sql).toBe("COMMIT");
    expect(fake.releases()).toBe(1);
  });

  it("refuses a revoked or expired session without running the work", async () => {
    const fake = fakePool(null);
    const work = vi.fn();
    expect(
      await status(withWorkflowTx(fake.pool, ACTOR, MANAGER_ROLES, work))
    ).toBe(401);
    expect(work).not.toHaveBeenCalled();
    expect(fake.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(fake.releases()).toBe(1);
  });

  it("uses the role re-read from the database, not the one on the session", async () => {
    // The cached identity says owner; the database says analyst.
    const fake = fakePool("analyst");
    const work = vi.fn();
    expect(
      await status(
        withWorkflowTx(
          fake.pool,
          { ...ACTOR, role: "owner" },
          MANAGER_ROLES,
          work
        )
      )
    ).toBe(403);
    expect(work).not.toHaveBeenCalled();
  });

  it("rolls back and releases when the work throws", async () => {
    const fake = fakePool("owner");
    await expect(
      withWorkflowTx(fake.pool, ACTOR, MANAGER_ROLES, async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
    expect(fake.calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(fake.releases()).toBe(1);
  });
});

describe("operator notes", () => {
  it("validates before connecting", async () => {
    const fake = fakePool("moderator");
    expect(
      await status(
        addNote(fake.pool, ACTOR, {
          subjectKind: "user",
          subjectId: "0",
          body: "x",
        })
      )
    ).toBe(400);
    expect(await status(listNotes(fake.pool, ACTOR, "nope", "1"))).toBe(400);
    expect(fake.connects()).toBe(0);
  });

  it("stores the note and one audit row in the same transaction, without the body", async () => {
    const fake = fakePool("moderator", [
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
              author_name: "Moe",
              created_at: "2026-12-07T10:00:00.000Z",
            },
          ],
        },
      ],
    ]);
    const note = await addNote(fake.pool, ACTOR, {
      subjectKind: "user",
      subjectId: "42",
      body: "Called twice",
    });
    expect(note).toMatchObject({
      subjectKind: "user",
      subjectId: "42",
      body: "Called twice",
      authorName: "Moe",
    });
    const audit = auditRows(fake);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].params)).not.toContain("Called twice");
    expect(audit[0].params).toContain("note.add");
    expect(fake.calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("refuses an analyst and a full subject", async () => {
    expect(
      await status(
        addNote(fakePool("analyst").pool, ACTOR, {
          subjectKind: "user",
          subjectId: "1",
          body: "x",
        })
      )
    ).toBe(403);
    const full = fakePool("owner", [
      [/count\(\*\)/, { rows: [{ total: MAX_NOTES_PER_SUBJECT }] }],
    ]);
    expect(
      await status(
        addNote(full.pool, ACTOR, {
          subjectKind: "user",
          subjectId: "1",
          body: "x",
        })
      )
    ).toBe(409);
    expect(auditRows(full)).toHaveLength(0);
  });

  it("lets an analyst read notes", async () => {
    const fake = fakePool("analyst", [
      [/FROM circles_admin\.operator_notes/, { rows: [] }],
    ]);
    expect(await listNotes(fake.pool, ACTOR, "user", "42")).toEqual([]);
  });
});

describe("reason templates", () => {
  const valid = {
    kind: "removal",
    title: "Spam",
    body: "Promotional spam.",
    active: true,
  };

  it("is limited to owners and admins", async () => {
    expect(
      await status(saveReasonTemplate(fakePool("moderator").pool, ACTOR, valid))
    ).toBe(403);
  });

  it("caps active templates per kind", async () => {
    const fake = fakePool("admin", [
      [/count\(\*\)/, { rows: [{ total: 20 }] }],
    ]);
    expect(await status(saveReasonTemplate(fake.pool, ACTOR, valid))).toBe(409);
  });

  it("maps a duplicate title and a missing id to clear errors", async () => {
    const dup = fakePool("admin", [[/count\(\*\)/, { rows: [{ total: 0 }] }]]);
    const original = dup.pool.connect.bind(dup.pool);
    dup.pool.connect = async () => {
      const client = await original();
      const query = client.query.bind(client);
      client.query = (async (sql: string, params?: unknown[]) => {
        if (/INSERT INTO circles_admin\.reason_templates/.test(sql))
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        return query(sql, params);
      }) as typeof client.query;
      return client;
    };
    expect(await status(saveReasonTemplate(dup.pool, ACTOR, valid))).toBe(409);
    const missing = fakePool("admin", [
      [/count\(\*\)/, { rows: [{ total: 0 }] }],
    ]);
    expect(
      await status(
        saveReasonTemplate(missing.pool, ACTOR, {
          ...valid,
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        })
      )
    ).toBe(404);
  });

  it("audits a create without copying the reason text", async () => {
    const fake = fakePool("owner", [
      [/count\(\*\)/, { rows: [{ total: 0 }] }],
      [
        /INSERT INTO circles_admin\.reason_templates/,
        {
          rows: [
            {
              id: "t1",
              kind: "removal",
              title: "Spam",
              body: "Promotional spam.",
              active: true,
            },
          ],
        },
      ],
    ]);
    const saved = await saveReasonTemplate(fake.pool, ACTOR, valid);
    expect(saved.id).toBe("t1");
    expect(JSON.stringify(auditRows(fake)[0].params)).not.toContain(
      "Promotional"
    );
  });
});

describe("watchlist", () => {
  it("normalises terms and refuses regular-expression-looking input only as literal text", async () => {
    const fake = fakePool("admin", [
      [/count\(\*\)/, { rows: [{ total: 0 }] }],
      [
        /INSERT INTO circles_admin\.watchlist_terms/,
        p => ({
          rows: [{ id: "w1", term: p[1], whole_word: p[2], active: p[3] }],
        }),
      ],
    ]);
    const term = await saveWatchlistTerm(fake.pool, ACTOR, {
      term: "  Free   MONEY ",
      wholeWord: true,
      active: true,
    });
    expect(term.term).toBe("free money");
  });

  it("is capped and manager-only, and removal needs a valid id", async () => {
    expect(
      await status(
        saveWatchlistTerm(fakePool("moderator").pool, ACTOR, {
          term: "abc",
          wholeWord: true,
          active: true,
        })
      )
    ).toBe(403);
    const full = fakePool("admin", [
      [/count\(\*\)/, { rows: [{ total: 200 }] }],
    ]);
    expect(
      await status(
        saveWatchlistTerm(full.pool, ACTOR, {
          term: "abc",
          wholeWord: true,
          active: true,
        })
      )
    ).toBe(409);
    expect(
      await status(
        removeWatchlistTerm(fakePool("admin").pool, ACTOR, "not-a-uuid")
      )
    ).toBe(400);
    expect(
      await status(
        removeWatchlistTerm(
          fakePool("admin").pool,
          ACTOR,
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        )
      )
    ).toBe(404);
  });
});

describe("announcements", () => {
  const future = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString();
  const input = () => ({
    title: "Maintenance",
    body: "Brief downtime.",
    severity: "warning",
    startsAt: future(0.1),
    endsAt: future(1),
  });

  it("is owner-only", async () => {
    expect(
      await status(createAnnouncement(fakePool("admin").pool, ACTOR, input()))
    ).toBe(403);
    expect(
      await status(
        withdrawAnnouncement(
          fakePool("admin").pool,
          ACTOR,
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        )
      )
    ).toBe(403);
  });

  it("refuses an announcement that has already ended, before connecting", async () => {
    const fake = fakePool("owner");
    const past = { ...input(), startsAt: future(-2), endsAt: future(-1) };
    expect(await status(createAnnouncement(fake.pool, ACTOR, past))).toBe(400);
    expect(fake.connects()).toBe(0);
  });

  it("takes the creation lock and enforces the cap", async () => {
    const full = fakePool("owner", [[/count\(\*\)/, { rows: [{ total: 3 }] }]]);
    expect(await status(createAnnouncement(full.pool, ACTOR, input()))).toBe(
      409
    );
    expect(full.calls.some(c => /pg_advisory_xact_lock/.test(c.sql))).toBe(
      true
    );
    expect(auditRows(full)).toHaveLength(0);
  });

  it("creates with one audit row, and withdraws only an active one", async () => {
    const fake = fakePool("owner", [
      [/count\(\*\)/, { rows: [{ total: 0 }] }],
      [
        /WHERE a\.id/,
        {
          rows: [
            {
              id: "a1",
              title: "Maintenance",
              body: "Brief downtime.",
              severity: "warning",
              starts_at: future(0.1),
              ends_at: future(1),
              withdrawn_at: null,
              author_name: "Olive",
            },
          ],
        },
      ],
    ]);
    const created = await createAnnouncement(fake.pool, ACTOR, input());
    expect(created.severity).toBe("warning");
    expect(auditRows(fake)).toHaveLength(1);
    expect(
      await status(
        withdrawAnnouncement(
          fakePool("owner").pool,
          ACTOR,
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        )
      )
    ).toBe(404);
  });
});

describe("preferences", () => {
  it("merges a patch into the stored row for the acting operator only", async () => {
    const fake = fakePool("analyst", [
      [
        /INSERT INTO circles_admin\.operator_preferences/,
        { rows: [{ prefs: { density: "compact" } }] },
      ],
    ]);
    const prefs = await updatePreferences(fake.pool, ACTOR, {
      density: "compact",
    });
    expect(prefs.density).toBe("compact");
    expect(prefs.landingPage).toBe("overview");
    const write = fake.calls.find(c => /operator_preferences/.test(c.sql))!;
    expect(write.params[0]).toBe(ACTOR.operatorId);
    expect(auditRows(fake)).toHaveLength(0);
  });

  it("falls back to defaults for unreadable stored data and rejects unknown keys", async () => {
    const fake = fakePool("owner", [
      [
        /FROM circles_admin\.operator_preferences/,
        { rows: [{ prefs: { density: "huge", landingPage: "nowhere" } }] },
      ],
    ]);
    expect((await loadPreferences(fake.pool, ACTOR)).density).toBe(
      "comfortable"
    );
    expect(
      await status(updatePreferences(fake.pool, ACTOR, { role: "owner" }))
    ).toBe(400);
  });
});

describe("appeal reviews", () => {
  it("bounds and canonicalises post ids", () => {
    expect(parsePostIds("1,2,2,3")).toEqual(["1", "2", "3"]);
    expect(parsePostIds(undefined)).toEqual([]);
    expect(() => parsePostIds("1,abc")).toThrow(AdminServiceError);
    expect(() =>
      parsePostIds(Array.from({ length: 51 }, (_, i) => i + 1).join(","))
    ).toThrow(AdminServiceError);
  });

  it("is moderator-and-up, refuses a second review by the same operator, and audits the stance", async () => {
    expect(
      await status(
        submitAppealReview(fakePool("analyst").pool, ACTOR, {
          postId: "9",
          stance: "keep",
          note: "ok",
        })
      )
    ).toBe(403);
    const ok = fakePool("moderator", [
      [/FROM circles_admin\.appeal_reviews r/, { rows: [] }],
    ]);
    await submitAppealReview(ok.pool, ACTOR, {
      postId: "9",
      stance: "restore",
      note: "Looks fine",
    });
    expect(auditRows(ok)).toHaveLength(1);
    expect(auditRows(ok)[0].params).toContain("appeal_review.submit");

    const dup = fakePool("moderator");
    const original = dup.pool.connect.bind(dup.pool);
    dup.pool.connect = async () => {
      const client = await original();
      const query = client.query.bind(client);
      client.query = (async (sql: string, params?: unknown[]) => {
        if (/INSERT INTO circles_admin\.appeal_reviews/.test(sql))
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        return query(sql, params);
      }) as typeof client.query;
      return client;
    };
    expect(
      await status(
        submitAppealReview(dup.pool, ACTOR, {
          postId: "9",
          stance: "keep",
          note: "again",
        })
      )
    ).toBe(409);
  });
});

describe("source appeal status", () => {
  it("returns only the status and treats a missing reader as unavailable", async () => {
    expect(
      await status(readPostAppealStatus(fakePool("analyst").pool, ACTOR, "9"))
    ).toBe(403);
    expect(
      await status(readPostAppealStatus(fakePool("moderator").pool, ACTOR, "0"))
    ).toBe(400);

    const pending = fakePool("moderator", [
      [/read_post_appeal_status/, { rows: [{ status: "pending" }] }],
    ]);
    expect(await readPostAppealStatus(pending.pool, ACTOR, "9")).toEqual({
      available: true,
      status: "pending",
    });
    const sql = pending.calls.map(call => call.sql).join("\n");
    expect(sql).toContain("read_post_appeal_status");
    expect(sql).not.toMatch(/authorId|decidedById|decisionNote|"reason"/);

    const empty = fakePool("owner", [
      [/read_post_appeal_status/, { rows: [{ status: null }] }],
    ]);
    expect(await readPostAppealStatus(empty.pool, ACTOR, "9")).toEqual({
      available: true,
      status: "none",
    });

    const missing = fakePool("moderator", [
      [
        /read_post_appeal_status/,
        () => {
          throw Object.assign(new Error("missing"), { code: "42883" });
        },
      ],
    ]);
    expect(await readPostAppealStatus(missing.pool, ACTOR, "9")).toEqual({
      available: false,
    });
  });
});

describe("strikes, workload and digest", () => {
  it("counts only recent history, never selects a reporter, and is advisory", async () => {
    const now = Date.parse("2026-12-07T12:00:00Z");
    const fake = fakePool("moderator", [
      [
        /safetyReports/,
        {
          rows: [
            {
              status: "actioned",
              created_at: "2026-12-01T00:00:00Z",
              reviewed_at: "2026-12-02T00:00:00Z",
            },
            {
              status: "dismissed",
              created_at: "2026-11-20T00:00:00Z",
              reviewed_at: "2026-11-21T00:00:00Z",
            },
            {
              status: "open",
              created_at: "2026-12-06T00:00:00Z",
              reviewed_at: null,
            },
          ],
        },
      ],
      [
        /action = 'user.suspend'/,
        { rows: [{ created_at: "2026-10-01T00:00:00Z" }] },
      ],
    ]);
    const summary = await loadUserStrikes(fake.pool, ACTOR, "42", now);
    expect(summary.counts).toEqual({
      actionedReports: 1,
      dismissedReports: 1,
      openReports: 1,
      suspensions: 1,
    });
    const sql = fake.calls.map(c => c.sql).join("\n");
    expect(sql).not.toMatch(/reporter/i);
    expect(await status(loadUserStrikes(fake.pool, ACTOR, "4x"))).toBe(400);
    expect(
      await status(loadUserStrikes(fakePool("analyst").pool, ACTOR, "42"))
    ).toBe(403);
  });

  it("reports workload to managers only, as counts", async () => {
    const fake = fakePool("admin", [
      [
        /review_handoffs/,
        {
          rows: [
            {
              operator_id: "op1",
              name: "Moe",
              role: "moderator",
              claimed: 7,
              oldest_claim_at: new Date("2026-12-01T00:00:00Z"),
            },
            {
              operator_id: "op2",
              name: "Ada",
              role: "admin",
              claimed: 0,
              oldest_claim_at: null,
            },
          ],
        },
      ],
    ]);
    const report = await loadReviewerWorkload(fake.pool, ACTOR);
    expect(report.capacity).toBe(25);
    expect(report.reviewers).toEqual([
      {
        operatorId: "op1",
        name: "Moe",
        role: "moderator",
        claimedCases: 7,
        oldestClaimAt: "2026-12-01T00:00:00.000Z",
      },
      {
        operatorId: "op2",
        name: "Ada",
        role: "admin",
        claimedCases: 0,
        oldestClaimAt: null,
      },
    ]);
    expect(
      await status(loadReviewerWorkload(fakePool("moderator").pool, ACTOR))
    ).toBe(403);
  });

  it("sends counts only, and says plainly when no webhook is configured", async () => {
    const handlers: Parameters<typeof fakePool>[1] = [
      [/safetyReports/, { rows: [{ open: 12, waiting: 4 }] }],
      [/review_handoffs/, { rows: [{ cases: 9, reviewers: 3 }] }],
    ];
    vi.stubEnv("CIRCLES_ADMIN_POSTURE_WEBHOOK_URL", "");
    vi.stubEnv("CIRCLES_ADMIN_SENSITIVE_ACTION_WEBHOOK_URL", "");
    vi.stubEnv("CIRCLES_ADMIN_POSTURE_DIGEST_WEBHOOK_URL", "");
    const none = await sendSafetyDigest(
      fakePool("owner", handlers).pool,
      ACTOR,
      new Date("2026-12-07T09:30:00Z")
    );
    expect(none.sent).toBe(false);
    expect(none.preview).toContain("Open platform safety reports: 12.");
    expect(none.preview).toContain(
      "4 open reports have waited 3 days or longer."
    );

    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv(
      "CIRCLES_ADMIN_POSTURE_DIGEST_WEBHOOK_URL",
      "https://hooks.example.test/digest"
    );
    const sent = await sendSafetyDigest(
      fakePool("owner", handlers).pool,
      ACTOR
    );
    expect(sent.sent).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = String(fetchMock.mock.calls[0][1].body);
    expect(body).not.toContain(ACTOR.email);
    expect(body).not.toContain(ACTOR.name);
    vi.unstubAllGlobals();
  });
});
