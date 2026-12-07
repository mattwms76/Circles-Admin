// Author: Grok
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
        { type: "settings.update", value: base, note: "Review", requestId },
        undefined
      ).action.type
    ).toBe("settings.update");
    expect(() =>
      parseActionRequest(
        {
          type: "settings.update",
          value: { ...base, maxUploadMb: 21 },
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
