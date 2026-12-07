// Author: Grok
import { describe, expect, it } from "vitest";
import {
  isRetiredLiveAdminActionType,
  retiredLiveAdminActionMessage,
} from "./retired-actions";

describe("retired live admin actions", () => {
  it.each([
    "user.status",
    "user.verify",
    "circle.status",
    "post.status",
    "report.resolve",
    "stream.end",
  ])("identifies the retained demo-only action type %s", actionType => {
    expect(isRetiredLiveAdminActionType(actionType)).toBe(true);
    if (isRetiredLiveAdminActionType(actionType)) {
      expect(retiredLiveAdminActionMessage(actionType)).not.toHaveLength(0);
    }
  });

  it.each([
    undefined,
    null,
    "",
    "user.status ",
    "user.suspend",
    { type: "user.status" },
    ["user.status"],
  ])("does not classify malformed raw action input as retired: %j", input => {
    expect(isRetiredLiveAdminActionType(input)).toBe(false);
  });

  it.each([
    "settings.update",
    "operator.save",
    "operator.revoke",
    "stream.forceEnd",
  ])("does not retire supported live or native action type %s", actionType => {
    expect(isRetiredLiveAdminActionType(actionType)).toBe(false);
  });
});
