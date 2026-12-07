// @vitest-environment jsdom
// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuditPage } from "../../client/src/pages/admin/operations/AuditPage";
import { createDemo } from "../../client/src/admin/demo";

function renderAudit(rows: ReturnType<typeof createDemo>) {
  // Matches how the other console render tests stub the browser location.
  vi.stubGlobal("location", new URL("https://admin.example.test/audit"));
  try {
    return renderToStaticMarkup(
      createElement(AuditPage as never, { data: rows, search: "" })
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

function withEntry(target: string, targetId: string, targetExists?: boolean) {
  const data = createDemo();
  data.audit = [
    {
      id: "a1",
      actor: "Ada",
      actorRole: "admin",
      action: "post.status",
      target,
      targetId,
      note: "n",
      createdAt: new Date().toISOString(),
      ...(targetExists === undefined ? {} : { targetExists }),
    },
    ...data.audit.slice(1),
  ];
  return data;
}

describe("audit deep links in the console", () => {
  it("links a live target to its record page", () => {
    const html = renderAudit(withEntry("post", "77", true));
    expect(html).toContain('href="/content?record=77"');
  });

  it("marks a target that no longer exists instead of linking it", () => {
    const html = renderAudit(withEntry("post", "77", false));
    expect(html).not.toContain('href="/content?record=77"');
    expect(html).toContain("deleted");
  });

  it("leaves a kind with no console surface as plain text", () => {
    const html = renderAudit(withEntry("mystery", "5", true));
    expect(html).not.toContain("?record=5");
    expect(html).toContain("mystery");
  });
});
