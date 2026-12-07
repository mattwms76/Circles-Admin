// Author: Grok
import { describe, expect, it } from "vitest";
import {
  auditTargetLink,
  isKnownAuditTargetKind,
} from "../../shared/audit-links";

describe("audit target links", () => {
  it("maps every routable target kind to its console surface", () => {
    expect(auditTargetLink("user", "42")).toEqual({
      href: "/users?record=42",
      label: "user",
    });
    expect(auditTargetLink("post", "7")?.href).toBe("/content?record=7");
    expect(auditTargetLink("report", "9")?.href).toBe("/reports?record=9");
    expect(auditTargetLink("circle", "3")?.href).toBe("/circles?record=3");
    expect(auditTargetLink("stream", "5")?.href).toBe("/live?record=5");
    expect(auditTargetLink("operator", "uuid-1")?.href).toBe(
      "/team?record=uuid-1"
    );
    expect(auditTargetLink("moderation_case", "11")?.href).toBe(
      "/reports?record=11"
    );
  });

  it("sends platform settings to the settings page", () => {
    expect(auditTargetLink("settings", "platform")).toEqual({
      href: "/settings",
      label: "platform settings",
    });
  });

  it("refuses to invent a link for an unknown kind", () => {
    expect(auditTargetLink("mystery", "1")).toBeNull();
    expect(isKnownAuditTargetKind("mystery")).toBe(false);
  });

  it("does not link an operator row recorded before the record existed", () => {
    expect(auditTargetLink("operator", "new")).toBeNull();
    expect(auditTargetLink("operator", "")).toBeNull();
  });

  it("encodes ids so a value cannot break out of the query string", () => {
    expect(auditTargetLink("user", "a&b=c")?.href).toBe(
      "/users?record=a%26b%3Dc"
    );
  });
});
