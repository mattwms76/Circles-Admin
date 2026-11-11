import { describe, expect, it } from "vitest";
import { AdminValidationError, parseActionRequest } from "./validation";

const requestId = "7f5c944b-4681-4ec5-b6d2-2b30f5c7c260";

describe("admin action validation", () => {
  it("accepts the UI raw AdminAction JSON with a header UUID", () => {
    expect(
      parseActionRequest(
        {
          type: "user.status",
          id: "42",
          value: "suspended",
          note: "Repeated abuse",
        },
        requestId
      )
    ).toEqual({
      requestId,
      action: {
        type: "user.status",
        id: "42",
        value: "suspended",
        note: "Repeated abuse",
      },
    });
  });

  it("requires matching header/body request identifiers", () => {
    expect(() =>
      parseActionRequest(
        { type: "stream.end", id: "2", note: "Ended", requestId },
        "aeb2fb55-b97f-4ef4-a71a-7b6d0d06d0fc"
      )
    ).toThrow(AdminValidationError);
  });

  it("rejects the retained demo-only legacy stream action at the live request boundary", () => {
    expect(() =>
      parseActionRequest(
        { type: "stream.end", id: "2", note: "Ended", requestId },
        undefined
      )
    ).toThrow("Legacy stream ending is unavailable");
  });

  it("rejects SQL-shaped IDs before they reach source-table casts", () => {
    expect(() =>
      parseActionRequest(
        {
          type: "post.status",
          id: "1; DROP TABLE circles_app.posts",
          value: "removed",
          note: "Reason",
          requestId,
        },
        undefined
      )
    ).toThrow("Invalid target identifier");
  });

  it("enforces the UI-approved settings ranges", () => {
    const base = {
      appName: "Circles",
      supportEmail: "support@example.test",
      description: "Configuration",
      registrationsOpen: true,
      circleCreationEnabled: true,
      liveStreamingEnabled: true,
      maintenanceMode: false,
      maxUploadMb: 20,
      reportThreshold: 100,
    };
    expect(
      parseActionRequest(
        {
          type: "settings.update",
          value: base,
          expectedSettings: base,
          note: "Review",
          requestId,
        },
        undefined
      ).action.type
    ).toBe("settings.update");
    expect(() =>
      parseActionRequest(
        {
          type: "settings.update",
          value: { ...base, maxUploadMb: 21 },
          expectedSettings: base,
          note: "Review",
          requestId,
        },
        undefined
      )
    ).toThrow("Invalid maximum upload size");
    expect(() =>
      parseActionRequest(
        {
          type: "settings.update",
          value: { ...base, reportThreshold: 101 },
          expectedSettings: base,
          note: "Review",
          requestId,
        },
        undefined
      )
    ).toThrow("Invalid report threshold");
  });

  it("limits operator source identities to the exact mobile openId bound", () => {
    expect(() =>
      parseActionRequest(
        {
          type: "operator.save",
          id: "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b",
          value: {
            name: "Operator",
            email: "operator@example.test",
            openId: "a".repeat(65),
            role: "analyst",
          },
          note: "Bound identity input",
          requestId,
        },
        undefined
      )
    ).toThrow("Invalid operator identity");
  });
});

const settings = {
  appName: "Circles",
  supportEmail: "support@example.test",
  description: "Configuration",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};

function parseSettings(expectedSettings: unknown, value: unknown = settings) {
  return parseActionRequest(
    { type: "settings.update", value, expectedSettings, note: "Review" },
    requestId
  ).action;
}

describe("settings precondition validation", () => {
  it("requires the live snapshot even though the shared demo contract is optional", () => {
    expect(() => parseSettings(undefined)).toThrow(
      "An expected settings snapshot is required"
    );
  });

  it("preserves exact snapshot strings while normalizing only the desired values", () => {
    const raw = {
      ...settings,
      appName: " Circles ",
      supportEmail: " SUPPORT@example.test ",
      description: " Configuration ",
    };
    const action = parseSettings(raw, raw);
    expect(action).toEqual({
      type: "settings.update",
      expectedSettings: raw,
      value: settings,
      note: "Review",
    });
  });

  it("accepts the legitimate DEFAULT_SETTINGS empty supportEmail and description snapshot", () => {
    const defaults = { ...settings, supportEmail: "", description: "" };
    expect(parseSettings(defaults)).toMatchObject({
      expectedSettings: defaults,
    });
  });

  it("keeps desired-value empty support email invalid", () => {
    expect(() =>
      parseSettings(settings, { ...settings, supportEmail: "" })
    ).toThrow("Invalid support email");
  });

  it.each([null, [], "settings"])(
    "rejects a non-object snapshot: %j",
    input => {
      expect(() => parseSettings(input)).toThrow(AdminValidationError);
    }
  );

  it("requires exactly the nine known snapshot keys", () => {
    const { description: _description, ...missing } = settings;
    expect(() => parseSettings(missing)).toThrow("Invalid settings");
    expect(() => parseSettings({ ...settings, unknown: "unsafe" })).toThrow(
      "Invalid settings"
    );
    expect(() => parseSettings({ ...missing, unknown: "unsafe" })).toThrow(
      "Invalid settings"
    );
  });

  it.each([
    { appName: "" },
    { appName: "a".repeat(161) },
    { appName: ` ${"a".repeat(159)} ` },
    { appName: null },
    { supportEmail: "a".repeat(321) },
    { supportEmail: ` ${"a".repeat(319)} ` },
    { supportEmail: null },
    { description: "a".repeat(10_001) },
    { description: null },
    { registrationsOpen: 1 },
    { circleCreationEnabled: "true" },
    { liveStreamingEnabled: null },
    { maintenanceMode: 0 },
    { maxUploadMb: 0 },
    { maxUploadMb: 21 },
    { maxUploadMb: 1.5 },
    { maxUploadMb: "20" },
    { maxUploadMb: Number.NaN },
    { reportThreshold: 0 },
    { reportThreshold: 101 },
    { reportThreshold: 3.5 },
    { reportThreshold: "3" },
    { reportThreshold: Number.POSITIVE_INFINITY },
  ])("rejects malformed or out-of-bounds snapshot field: %j", change => {
    expect(() => parseSettings({ ...settings, ...change })).toThrow(
      AdminValidationError
    );
  });

  it("accepts exact string-length and numeric boundaries without trimming", () => {
    const bounded = {
      ...settings,
      appName: " ".repeat(160),
      supportEmail: " ".repeat(320),
      description: " ".repeat(10_000),
      maxUploadMb: 1,
      reportThreshold: 100,
    };
    expect(parseSettings(bounded)).toMatchObject({ expectedSettings: bounded });
  });
});
