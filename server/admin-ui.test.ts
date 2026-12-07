// Author: Grok
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Operations from "../client/src/pages/admin/Operations";
import { createDemo } from "../client/src/admin/demo";
import type { PageKey } from "../shared/admin";
const render = (page: PageKey, search = "", analyst = false) => {
  const data = createDemo();
  if (analyst) data.actor.role = "analyst";
  return renderToStaticMarkup(
    createElement(Operations, {
      page,
      data,
      search,
      onAction: async () => {},
      refresh: async () => {},
    })
  );
};
describe("reachable standalone management pages", () => {
  it.each([
    "users",
    "circles",
    "content",
    "reports",
    "live",
    "team",
    "audit",
    "settings",
  ] as PageKey[])("renders %s with an explicit demo label", page => {
    expect(render(page)).toContain("Demo workspace");
  });
  it("finds reports by global report number", () => {
    const html = render("reports", "1042");
    expect(html).toContain("1 matching");
    expect(html).toContain("Spam or scam");
  });
  it("shows a meaningful empty state", () => {
    expect(render("users", "not-a-real-member")).toContain(
      "No users match these filters"
    );
  });
  it("does not claim live video playback", () => {
    expect(render("live")).toContain("No playback is available");
  });
  it("shows role restrictions for analysts", () => {
    expect(render("content", "", true)).toContain(
      "Your role has read-only access"
    );
  });
  it("requires identity rather than claiming sent invitations", () => {
    expect(render("team")).toContain("Provision operator");
    expect(render("team")).not.toContain("Invitation sent");
  });
  it("disables platform admin selection", () => {
    const html = render("users");
    expect(html).toMatch(/aria-label="Select Ava Mitchell"[^>]*disabled/);
  });
});
