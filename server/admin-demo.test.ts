import { describe, expect, it } from "vitest";
import { applyDemoAction, createDemo } from "../client/src/admin/demo";
import { canAct } from "../shared/admin";

describe("explicitly isolated demo workspace", () => {
  it("contains no live data or live connection", () => {
    const d = createDemo();
    expect(d.connection.mode).toBe("demo");
    expect(d.actor.id).toBe("demo-operator");
    expect(d.users.every(u => u.email.endsWith("@example.com"))).toBe(true);
  });
  it("suspends a user and records an audit event without modifying the original", () => {
    const d = createDemo();
    const n = applyDemoAction(d, {
      type: "user.status",
      id: "2",
      value: "suspended",
      note: "Repeated policy violation",
    });
    expect(n.users[1].status).toBe("suspended");
    expect(d.users[1].status).toBe("active");
    expect(n.audit[0]).toMatchObject({
      actor: "Demo operator",
      targetId: "2",
      note: "Repeated policy violation",
      action: "user.status",
    });
  });
  it("protects platform admin accounts", () => {
    expect(() =>
      applyDemoAction(createDemo(), {
        type: "user.status",
        id: "1",
        value: "suspended",
        note: "Testing protection",
      })
    ).toThrow("Administrator accounts");
  });
  it("does not allow analyst mutations", () => {
    const d = createDemo();
    d.actor.role = "analyst";
    expect(() =>
      applyDemoAction(d, {
        type: "post.status",
        id: "1",
        value: "removed",
        note: "Policy review complete",
      })
    ).toThrow("role");
  });
  it("permits moderator content but not account enforcement", () => {
    expect(canAct("moderator", "post.status")).toBe(true);
    expect(canAct("moderator", "user.status")).toBe(false);
    expect(canAct("moderator", "settings.update")).toBe(false);
  });
  it("keeps owner-only operator provisioning", () => {
    expect(canAct("owner", "operator.save")).toBe(true);
    expect(canAct("admin", "operator.save")).toBe(false);
    expect(canAct("admin", "settings.update")).toBe(true);
  });
  it("requires a meaningful audit reason", () => {
    expect(() =>
      applyDemoAction(createDemo(), {
        type: "post.status",
        id: "1",
        value: "removed",
        note: "  ",
      })
    ).toThrow("reason");
  });
  it("removes and restores content reversibly", () => {
    const d = createDemo();
    const removed = applyDemoAction(d, {
      type: "post.status",
      id: "1",
      value: "removed",
      note: "Awaiting guideline review",
    });
    expect(removed.posts[0].status).toBe("removed");
    const restored = applyDemoAction(removed, {
      type: "post.status",
      id: "1",
      value: "published",
      note: "Reviewed and approved",
    });
    expect(restored.posts[0].status).toBe("published");
    expect(restored.audit.length).toBe(d.audit.length + 2);
  });
  it("locks final report decisions", () => {
    const d = applyDemoAction(createDemo(), {
      type: "report.resolve",
      id: "1042",
      value: "resolved",
      note: "Content reviewed and removed",
    });
    expect(d.reports[0].reviewer).toBe("Demo operator");
    expect(() =>
      applyDemoAction(d, {
        type: "report.resolve",
        id: "1042",
        value: "dismissed",
        note: "Different final outcome",
      })
    ).toThrow("final decision");
  });
  it("disallows self-review", () => {
    const d = createDemo();
    d.actor.id = d.reports[0].subjectUserId;
    expect(() =>
      applyDemoAction(d, {
        type: "report.resolve",
        id: "1042",
        value: "dismissed",
        note: "Self-review disallowed",
      })
    ).toThrow("yourself");
  });
  it("ends demo stream and clears viewer count", () => {
    const d = applyDemoAction(createDemo(), {
      type: "stream.end",
      id: "1",
      note: "Broadcast violates rules",
    });
    expect(d.streams[0].status).toBe("ended");
    expect(d.streams[0].viewers).toBe(0);
  });
  it("validates settings bounds", () => {
    const d = createDemo();
    expect(() =>
      applyDemoAction(d, {
        type: "settings.update",
        value: { ...d.settings, maxUploadMb: 21 },
        note: "Update upload policy",
      })
    ).toThrow("upload limit");
  });
  it("protects owner operator and self", () => {
    expect(() =>
      applyDemoAction(createDemo(), {
        type: "operator.revoke",
        id: "demo-operator",
        note: "Attempted owner revocation",
      })
    ).toThrow("protected");
  });
  it("rejects duplicate operator identities", () => {
    expect(() =>
      applyDemoAction(createDemo(), {
        type: "operator.save",
        value: {
          name: "Alex Two",
          email: "alex2@example.com",
          openId: "demo-alex",
          role: "admin",
        },
        note: "New operator request",
      })
    ).toThrow("already");
  });
  it("returns an honest missing target error", () => {
    expect(() =>
      applyDemoAction(createDemo(), {
        type: "post.status",
        id: "999",
        value: "removed",
        note: "Missing post request",
      })
    ).toThrow("no longer exists");
  });
  it("provides ninety dated daily observations", () => {
    const d = createDemo();
    expect(d.analytics).toHaveLength(90);
    expect(new Set(d.analytics.map(p => p.date)).size).toBe(90);
  });
});

describe("canAct is deny-by-default", () => {
  it("refuses unrecognised roles and unlisted action types", () => {
    for (const type of [
      "user.status",
      "post.status",
      "settings.update",
      "operator.save",
    ] as const) {
      expect(canAct("superuser" as never, type)).toBe(false);
      expect(canAct(undefined as never, type)).toBe(false);
    }
    expect(canAct("owner", "constructor" as never)).toBe(false);
    expect(canAct("admin", "__proto__" as never)).toBe(false);
    expect(canAct("owner", "user.delete" as never)).toBe(false);
  });

  it("keeps analysts read-only", () => {
    for (const type of [
      "user.status",
      "user.verify",
      "circle.status",
      "post.status",
      "report.resolve",
      "stream.end",
      "settings.update",
      "operator.save",
      "operator.revoke",
    ] as const)
      expect(canAct("analyst", type)).toBe(false);
  });
});
