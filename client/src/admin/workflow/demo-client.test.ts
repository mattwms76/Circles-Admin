import { beforeEach, describe, expect, it } from "vitest";
import type { AdminReport, AdminRole, AdminSnapshot } from "@shared/admin";
import { NOTE_LIMITS } from "@shared/workflow/notes";
import { createDemo } from "../demo";
import {
  createDemoWorkflowClient,
  DEMO_PREFERENCES_KEY,
  WorkflowError,
} from "./demo-client";

function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: key => store.get(key) ?? null,
    key: index => [...store.keys()][index] ?? null,
    removeItem: key => void store.delete(key),
    setItem: (key, value) => void store.set(key, value),
  };
}

let snapshot: AdminSnapshot;
let role: AdminRole;
let storage: Storage;
let clock: number;

function client() {
  return createDemoWorkflowClient(
    {
      actor: () => ({ operatorId: "op-1", name: "Test Operator", role }),
      snapshot: () => snapshot,
      now: () => clock,
    },
    storage
  );
}

async function status(work: Promise<unknown>): Promise<number | "ok"> {
  try {
    await work;
    return "ok";
  } catch (cause) {
    if (cause instanceof WorkflowError) return cause.status;
    throw cause;
  }
}

beforeEach(() => {
  snapshot = createDemo();
  role = "owner";
  storage = memoryStorage();
  clock = Date.parse("2026-12-07T12:00:00Z");
});

describe("demo workflow client role rules", () => {
  it("lets analysts read shared records but not write them", async () => {
    role = "analyst";
    const api = client();
    expect(await api.listReasons()).not.toHaveLength(0);
    expect(await api.listNotes("user", "1")).toEqual([]);
    expect(
      await status(
        api.addNote({ subjectKind: "user", subjectId: "1", body: "hi there" })
      )
    ).toBe(403);
    expect(await status(api.listAppealReviews(["1"]))).toBe(403);
    expect(await status(api.readAppealStatus("1"))).toBe(403);
    expect(await status(api.loadStrikes("1"))).toBe(403);
    expect(await status(api.loadWorkload())).toBe(403);
  });

  it("restricts reasons, watchlist and workload to owner and admin", async () => {
    role = "moderator";
    const api = client();
    expect(
      await status(
        api.saveReason({
          kind: "removal",
          title: "Another",
          body: "Some reason text",
          active: true,
        })
      )
    ).toBe(403);
    expect(
      await status(
        api.saveTerm({ term: "scam link", wholeWord: true, active: true })
      )
    ).toBe(403);
    expect(await status(api.loadWorkload())).toBe(403);
    role = "admin";
    expect((await client().loadWorkload()).reviewers.length).toBeGreaterThan(0);
  });

  it("restricts announcements to the owner", async () => {
    const input = {
      title: "Maintenance",
      body: "The service will pause briefly.",
      severity: "info" as const,
      startsAt: new Date(clock).toISOString(),
      endsAt: new Date(clock + 3_600_000).toISOString(),
    };
    role = "admin";
    expect(await status(client().createAnnouncement(input))).toBe(403);
    role = "owner";
    const api = client();
    const created = await api.createAnnouncement(input);
    expect(created.withdrawnAt).toBeNull();
    await api.withdrawAnnouncement(created.id);
    expect(await status(api.withdrawAnnouncement(created.id))).toBe(404);
  });
});

describe("demo workflow client rules shared with the server", () => {
  it("rejects invalid notes and caps notes per record", async () => {
    const api = client();
    expect(
      await status(
        api.addNote({ subjectKind: "user", subjectId: "1", body: " " })
      )
    ).toBe(400);
    expect(
      await status(
        api.addNote({ subjectKind: "user", subjectId: "abc", body: "valid" })
      )
    ).toBe(400);
    for (let n = 0; n < NOTE_LIMITS.maxPerSubject; n += 1)
      await api.addNote({
        subjectKind: "user",
        subjectId: "1",
        body: `note ${n}`,
      });
    expect(
      await status(
        api.addNote({ subjectKind: "user", subjectId: "1", body: "one more" })
      )
    ).toBe(409);
    expect((await api.listNotes("user", "1")).length).toBeLessThanOrEqual(
      NOTE_LIMITS.maxPerSubject
    );
  });

  it("scopes notes to their record and returns the newest first", async () => {
    const api = client();
    await api.addNote({ subjectKind: "user", subjectId: "1", body: "first" });
    clock += 1000;
    await api.addNote({ subjectKind: "user", subjectId: "1", body: "second" });
    await api.addNote({ subjectKind: "circle", subjectId: "1", body: "other" });
    const notes = await api.listNotes("user", "1");
    expect(notes.map(note => note.body)).toEqual(["second", "first"]);
  });

  it("rejects duplicate reason titles and caps active reasons", async () => {
    const api = client();
    expect(
      await status(
        api.saveReason({
          kind: "removal",
          title: "Spam or promotion",
          body: "Duplicate title for the same decision",
          active: true,
        })
      )
    ).toBe(409);
    for (let n = 0; n < 20; n += 1)
      await status(
        api.saveReason({
          kind: "suspension",
          title: `Reason ${n}`,
          body: "Body text for the reason",
          active: true,
        })
      );
    expect(
      await status(
        api.saveReason({
          kind: "suspension",
          title: "Reason overflow",
          body: "Body text for the reason",
          active: true,
        })
      )
    ).toBe(409);
  });

  it("rejects duplicate watchlist terms and unknown ids", async () => {
    const api = client();
    expect(
      await status(
        api.saveTerm({ term: "FREE  money", wholeWord: true, active: true })
      )
    ).toBe(409);
    expect(await status(api.removeTerm("missing"))).toBe(404);
  });

  it("allows at most three live announcements", async () => {
    const api = client();
    const base = {
      body: "Details",
      severity: "info" as const,
      startsAt: new Date(clock).toISOString(),
      endsAt: new Date(clock + 3_600_000).toISOString(),
    };
    for (const title of ["One", "Two", "Three"])
      await api.createAnnouncement({ ...base, title });
    expect(
      await status(api.createAnnouncement({ ...base, title: "Four" }))
    ).toBe(409);
    expect(
      await status(
        api.createAnnouncement({
          ...base,
          title: "Past",
          endsAt: new Date(clock - 1000).toISOString(),
          startsAt: new Date(clock - 2000).toISOString(),
        })
      )
    ).toBe(400);
  });

  it("reports the sample source appeal as pending and every other post as none", async () => {
    const api = client();
    const pending = snapshot.posts.find(item => item.appealPending)!;
    const other = snapshot.posts.find(item => !item.appealPending)!;
    expect(await api.readAppealStatus(pending.id)).toEqual({
      available: true,
      status: "pending",
    });
    expect(await api.readAppealStatus(other.id)).toEqual({
      available: true,
      status: "none",
    });
    expect(await status(api.readAppealStatus("nope"))).toBe(400);
  });

  it("lets a reviewer submit one appeal review per post", async () => {
    const api = client();
    const post = snapshot.posts.find(item => item.appealPending)!;
    const seeded = await api.listAppealReviews([post.id]);
    expect(seeded).toHaveLength(1);
    const after = await api.submitAppealReview({
      postId: post.id,
      stance: "keep",
      note: "The removal was correct.",
    });
    expect(after).toHaveLength(2);
    expect(
      await status(
        api.submitAppealReview({
          postId: post.id,
          stance: "restore",
          note: "Changed my mind.",
        })
      )
    ).toBe(409);
  });

  it("persists preferences across clients and validates patches", async () => {
    const api = client();
    expect((await api.loadPreferences()).density).toBe("comfortable");
    await api.updatePreferences({ density: "compact" });
    expect((await client().loadPreferences()).density).toBe("compact");
    expect(JSON.parse(storage.getItem(DEMO_PREFERENCES_KEY)!).density).toBe(
      "compact"
    );
    expect(
      await status(api.updatePreferences({ density: "huge" } as never))
    ).toBe(400);
    storage.setItem(DEMO_PREFERENCES_KEY, "not json");
    expect((await client().loadPreferences()).density).toBe("comfortable");
  });

  it("derives strikes from the reports about a user", async () => {
    const make = (
      id: string,
      subjectUserId: string,
      status: AdminReport["status"]
    ): AdminReport => ({
      ...snapshot.reports[0],
      id,
      subjectUserId,
      status,
      createdAt: new Date(clock).toISOString(),
    });
    const reports = [
      make("r-1", "u-9", "resolved"),
      make("r-2", "u-9", "open"),
      make("r-3", "u-9", "dismissed"),
      make("r-4", "u-other", "open"),
    ];
    snapshot.reports = reports;
    const summary = await client().loadStrikes("u-9");
    expect(summary.counts).toMatchObject({
      actionedReports: 1,
      dismissedReports: 1,
      openReports: 1,
    });
    expect((await client().loadStrikes("nobody")).counts.actionedReports).toBe(
      0
    );
  });

  it("never sends a digest from the demo", async () => {
    const result = await client().sendDigest();
    expect(result.sent).toBe(false);
    expect(result.preview).not.toHaveLength(0);
  });
});
