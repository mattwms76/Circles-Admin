// Author: Grok
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  REMOVED_CONTENT_HOLD_DAYS,
  canAppealHeld,
  canRestoreHeld,
  daysLeft,
  holdEndsAt,
  removalHoldState,
} from "../../shared/removal-hold";
import {
  applyDemoAction,
  createDemo,
  purgeDemoHolds,
} from "../../client/src/admin/demo";

const DAY = 86_400_000;
const now = new Date("2026-12-03T12:00:00.000Z");
const at = (days: number) => new Date(now.getTime() + days * DAY);

describe("removal hold helpers", () => {
  it("holds removed content for 90 days", () => {
    expect(REMOVED_CONTENT_HOLD_DAYS).toBe(90);
    expect(holdEndsAt(now).toISOString()).toBe(at(90).toISOString());
    expect(holdEndsAt(now.toISOString()).getTime()).toBe(at(90).getTime());
  });

  it("counts whole days left, rounding up and never negative", () => {
    expect(daysLeft(at(90), now)).toBe(90);
    expect(daysLeft(at(3.2), now)).toBe(4);
    expect(daysLeft(at(0.01), now)).toBe(1);
    expect(daysLeft(at(0), now)).toBe(0);
    expect(daysLeft(at(-5), now)).toBe(0);
  });

  it("classifies held, appeal-pending, due and purged", () => {
    expect(removalHoldState({ purgeAfter: at(10) }, now)).toBe("held");
    expect(removalHoldState({ purgeAfter: at(-1) }, now)).toBe("due");
    expect(
      removalHoldState({ purgeAfter: at(-1), appealPending: true }, now)
    ).toBe("appeal-pending");
    expect(
      removalHoldState({ purgeAfter: at(-1), purgedAt: at(-1) }, now)
    ).toBe("purged");
  });

  it("refuses restore only once purged", () => {
    expect(canRestoreHeld("held")).toBe(true);
    expect(canRestoreHeld("appeal-pending")).toBe(true);
    expect(canRestoreHeld("due")).toBe(true);
    expect(canRestoreHeld("purged")).toBe(false);
  });

  it("allows appeals only while held and before the hold ends", () => {
    expect(canAppealHeld({ purgeAfter: at(1) }, now)).toBe(true);
    expect(canAppealHeld({ purgeAfter: at(0) }, now)).toBe(false);
    expect(canAppealHeld({ purgeAfter: at(1), purgedAt: at(0) }, now)).toBe(
      false
    );
    expect(canAppealHeld({ purgeAfter: at(1), appealPending: true }, now)).toBe(
      false
    );
  });

  it("rejects invalid dates", () => {
    expect(() => holdEndsAt("not a date")).toThrow(RangeError);
  });
});

describe("demo removal hold", () => {
  it("seeds held posts at different ages, an appeal and a purged record", () => {
    const d = createDemo();
    const removed = d.posts.filter(p => p.status === "removed");
    const states = removed.map(p =>
      removalHoldState({
        purgeAfter: p.purgeAfter!,
        purgedAt: p.purgedAt,
        appealPending: p.appealPending,
      })
    );
    expect(states).toContain("held");
    expect(states).toContain("appeal-pending");
    expect(states).toContain("purged");
    expect(states).not.toContain("due");
    const nearExpiry = removed.filter(
      p => !p.purgedAt && !p.appealPending && daysLeft(p.purgeAfter!) <= 7
    );
    expect(nearExpiry.length).toBeGreaterThan(0);
    const purged = removed.find(p => p.purgedAt)!;
    expect(purged.text).toBe("");
    expect(purged.image).toBe("");
  });

  it("records removedAt and purgeAfter on removal", () => {
    const before = Date.now();
    const n = applyDemoAction(createDemo(), {
      type: "post.status",
      id: "1",
      value: "removed",
      note: "Against guidelines",
    });
    const post = n.posts[0];
    expect(post.status).toBe("removed");
    const removedAt = Date.parse(post.removedAt!);
    expect(removedAt).toBeGreaterThanOrEqual(before);
    expect(Date.parse(post.purgeAfter!) - removedAt).toBe(90 * DAY);
    expect(post.purgedAt).toBeNull();
  });

  it("restores a held post exactly as before", () => {
    const d = createDemo();
    const original = structuredClone(d.posts[0]);
    const removed = applyDemoAction(d, {
      type: "post.status",
      id: "1",
      value: "removed",
      note: "Against guidelines",
    });
    const restored = applyDemoAction(removed, {
      type: "post.status",
      id: "1",
      value: "published",
      note: "Overturned on review",
    });
    expect(restored.posts[0]).toEqual(original);
  });

  it("restores a post whose appeal is pending", () => {
    const d = createDemo();
    const appeal = d.posts.find(p => p.appealPending)!;
    const n = applyDemoAction(d, {
      type: "post.status",
      id: appeal.id,
      value: "published",
      note: "Appeal overturned",
    });
    expect(n.posts.find(p => p.id === appeal.id)!.status).toBe("published");
  });

  it("refuses to restore a purged post", () => {
    const d = createDemo();
    const purged = d.posts.find(p => p.purgedAt)!;
    expect(() =>
      applyDemoAction(d, {
        type: "post.status",
        id: purged.id,
        value: "published",
        note: "Trying to restore",
      })
    ).toThrow("permanently deleted");
  });

  it("refuses to restore an author's own deletion", () => {
    const d = createDemo();
    const held = d.posts.find(
      p => p.status === "removed" && !p.purgedAt && !p.appealPending
    )!;
    held.removalSource = "author_deleted";
    expect(() =>
      applyDemoAction(d, {
        type: "post.status",
        id: held.id,
        value: "published",
        note: "Trying to restore",
      })
    ).toThrow("author deleted");
  });

  it("purges expired holds without a pending appeal and keeps appealed ones", () => {
    const d = createDemo();
    const later = new Date(Date.now() + 200 * DAY);
    const n = purgeDemoHolds(structuredClone(d), later);
    for (const post of n.posts.filter(p => p.status === "removed")) {
      if (post.appealPending) expect(post.purgedAt).toBeNull();
      else expect(post.purgedAt).toBeTruthy();
    }
  });

  it("starts a hold for removed posts saved before the hold existed", () => {
    const d = createDemo();
    const post = d.posts[0];
    post.status = "removed";
    const n = purgeDemoHolds(d);
    expect(n.posts[0].purgeAfter).toBeTruthy();
    expect(n.posts[0].purgedAt).toBeNull();
  });
});

describe("prepared removal-hold artifact", () => {
  const sql = readFileSync(
    new URL(
      "../../integration/prepared-removal-hold-20261203/001_native_removal_hold.sql",
      import.meta.url
    ),
    "utf8"
  );
  const resolve = sql.slice(
    sql.indexOf(
      "CREATE OR REPLACE FUNCTION circles_admin.native_moderation_resolve"
    ),
    sql.indexOf("CREATE OR REPLACE FUNCTION circles_admin.native_post_restore")
  );
  const restore = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION circles_admin.native_post_restore"),
    sql.indexOf(
      "CREATE OR REPLACE FUNCTION circles_admin.native_post_removal_hold"
    )
  );

  it("is prepared only behind the owner-approval guard with a rollback note", () => {
    expect(sql).toMatch(/^-- PREPARED ONLY/);
    expect(sql).toContain(
      "current_setting('circles.dbpolicy_approval', true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1'"
    );
    expect(sql).toContain("-- Rollback");
    expect(sql).toContain("002_rollback_native_removal_hold.sql");
    expect(sql.trim().endsWith("COMMIT;")).toBe(true);
  });

  it("holds instead of deleting on remove", () => {
    expect(resolve).not.toContain("DELETE FROM circles_app.posts");
    expect(resolve).toContain('INSERT INTO circles_app."contentTakedowns"');
    expect(resolve).toContain("'circle_moderation', 'circle_moderation'");
    expect(resolve).toContain("now() + interval '90 days'");
    expect(resolve).toContain(
      'ON CONFLICT ("targetType", "targetId") DO NOTHING'
    );
  });

  it("refuses to restore purged content or an author's deletion", () => {
    expect(restore).toContain('"purgedAt" IS NOT NULL');
    expect(restore).toContain(
      "This content was permanently deleted after its 90-day hold and cannot be restored"
    );
    expect(restore).toContain("source <> 'author_deleted'");
    expect(restore).toContain("a post its author deleted cannot be restored");
    expect(restore).toContain('DELETE FROM circles_app."contentTakedowns"');
    expect(restore).not.toMatch(/^\s*(?:SELECT|PERFORM)[^;]*FOR\s+UPDATE/m);
  });

  it("grants every routine to the runtime role only", () => {
    for (const name of [
      "native_moderation_resolve",
      "native_post_restore",
      "native_post_removal_hold",
    ]) {
      expect(sql).toMatch(
        new RegExp(
          `GRANT EXECUTE ON FUNCTION circles_admin\\.${name}\\([^)]*\\)\\s+TO circles_admin_runtime;`
        )
      );
    }
  });
  it("creates every routine as the native executor, never postgres", () => {
    expect(sql).not.toMatch(/OWNER\s+TO\s+postgres/i);
    const asExecutor = sql.indexOf(
      "SELECT set_config('role', 'circles_admin_native_executor', true);"
    );
    const back = sql.indexOf(
      "SELECT set_config('role', current_setting('circles_admin.removal_hold_principal'), true);"
    );
    expect(asExecutor).toBeGreaterThan(0);
    expect(back).toBeGreaterThan(asExecutor);
    for (const name of [
      "native_moderation_resolve",
      "native_post_restore",
      "native_post_removal_hold",
    ]) {
      const at = sql.indexOf(
        `CREATE OR REPLACE FUNCTION circles_admin.${name}`
      );
      expect(at).toBeGreaterThan(asExecutor);
      expect(at).toBeLessThan(back);
      const grant = sql.search(
        new RegExp(`GRANT EXECUTE ON FUNCTION circles_admin\\.${name}\\(`)
      );
      expect(grant).toBeGreaterThan(asExecutor);
      expect(grant).toBeLessThan(back);
    }
  });

  it("gives the executor only the takedown and appeal access the hold needs", () => {
    expect(sql).toContain(
      'GRANT SELECT, INSERT, DELETE ON TABLE circles_app."contentTakedowns" TO circles_admin_native_executor;'
    );
    expect(sql).toContain(
      'GRANT SELECT ON TABLE circles_app."moderationAppeals" TO circles_admin_native_executor;'
    );
    expect(sql).not.toMatch(/GRANT[^;]*UPDATE[^;]*"contentTakedowns"/);
    expect(sql).toContain("circles_admin_native_exec_contenttakedowns");
    expect(sql).toContain("circles_admin_native_exec_moderationappeals");
  });

  it("returns the temporary SET capability and schema CREATE before commit", () => {
    expect(sql).toContain(
      "REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;"
    );
    expect(sql).toContain("REVOKE circles_admin_native_executor FROM %I");
  });
});

describe("prepared removal-hold rollback", () => {
  const sql = readFileSync(
    new URL(
      "../../integration/prepared-removal-hold-20261203/002_rollback_native_removal_hold.sql",
      import.meta.url
    ),
    "utf8"
  );

  it("is prepared only behind the owner-approval guard", () => {
    expect(sql).toMatch(/^-- PREPARED ONLY/);
    expect(sql).toContain(
      "current_setting('circles.dbpolicy_approval', true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1'"
    );
    expect(sql.trim().endsWith("COMMIT;")).toBe(true);
  });

  it("restores the sealed hard-delete resolve as the native executor", () => {
    expect(sql).not.toMatch(/OWNER\s+TO\s+postgres/i);
    const asExecutor = sql.indexOf(
      "SELECT set_config('role', 'circles_admin_native_executor', true);"
    );
    const resolve = sql.indexOf(
      "CREATE OR REPLACE FUNCTION circles_admin.native_moderation_resolve"
    );
    expect(asExecutor).toBeGreaterThan(0);
    expect(resolve).toBeGreaterThan(asExecutor);
    expect(sql.slice(resolve)).toContain("DELETE FROM circles_app.posts");
  });

  it("drops the hold routines, policies and executor grants but keeps holds", () => {
    expect(sql).toMatch(
      /DROP FUNCTION IF EXISTS circles_admin\.native_post_restore\(/
    );
    expect(sql).toMatch(
      /DROP FUNCTION IF EXISTS circles_admin\.native_post_removal_hold\(/
    );
    expect(sql).toContain("circles_admin_native_exec_contenttakedowns");
    expect(sql).toContain("circles_admin_native_exec_moderationappeals");
    expect(sql).toContain(
      'REVOKE ALL ON TABLE circles_app."contentTakedowns" FROM circles_admin_native_executor;'
    );
    expect(sql).not.toMatch(/DELETE FROM circles_app\."contentTakedowns"/);
    expect(sql).not.toMatch(/^\s*TRUNCATE\b/im);
  });
});
