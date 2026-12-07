// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { isAdminSnapshotShape } from "../../client/src/admin/snapshot-shape";
import { itemFailureReason } from "./bulk";
import { readingReason } from "./posture";

class ServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const validSnapshot = () => ({
  connection: { mode: "live" },
  actor: { id: "op-1", role: "owner" },
  users: [],
  circles: [],
  posts: [],
  reports: [],
  streams: [],
  team: [],
  audit: [],
  analytics: [],
  settings: {},
  totals: {},
});

describe("snapshot shape check", () => {
  it("accepts a complete live or demo snapshot", () => {
    expect(isAdminSnapshotShape(validSnapshot())).toBe(true);
    expect(
      isAdminSnapshotShape({ ...validSnapshot(), connection: { mode: "demo" } })
    ).toBe(true);
  });

  it("rejects a snapshot missing any collection the pages read", () => {
    const { reports: _omitted, ...missing } = validSnapshot();
    expect(isAdminSnapshotShape(missing)).toBe(false);
  });

  it("accepts the live shape, where totals is null by design", () => {
    expect(isAdminSnapshotShape({ ...validSnapshot(), totals: null })).toBe(
      true
    );
  });

  it("rejects non-objects and an unknown connection mode", () => {
    expect(isAdminSnapshotShape(null)).toBe(false);
    expect(isAdminSnapshotShape("snapshot")).toBe(false);
    expect(
      isAdminSnapshotShape({
        ...validSnapshot(),
        connection: { mode: "staging" },
      })
    ).toBe(false);
  });

  it("rejects an actor without an id or role", () => {
    expect(
      isAdminSnapshotShape({ ...validSnapshot(), actor: { role: "owner" } })
    ).toBe(false);
  });
});

describe("failure reasons never carry driver text", () => {
  it("passes through an authored service message", () => {
    expect(
      itemFailureReason(new ServiceError(403, "Not this operator's to change"))
    ).toBe("Not this operator's to change");
  });

  it("replaces a driver error that carries SQL text", () => {
    const driver = new Error(
      'relation "circles_app.users" does not exist at host db.internal'
    );
    expect(itemFailureReason(driver)).toBe("The item could not be updated.");
  });

  it("gives posture a fixed reason and logs only the error class", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const reason = readingReason(new TypeError("secret host 10.0.0.4"));
    expect(reason).toBe("The signal could not be read.");
    expect(warn).toHaveBeenCalledWith(expect.any(String), "TypeError");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("10.0.0.4");
    warn.mockRestore();
  });
});
