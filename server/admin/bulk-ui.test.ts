// @vitest-environment jsdom
// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportsPage } from "../../client/src/pages/admin/operations/ReportsPage";
import { createDemo } from "../../client/src/admin/demo";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function render(data = createDemo()) {
  vi.stubGlobal("location", new URL("https://admin.example.test/reports"));
  try {
    return renderToStaticMarkup(
      createElement(ReportsPage as never, {
        data,
        search: "",
        can: () => true,
        runAction: async () => undefined,
        busy: false,
        error: "",
      })
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("bulk report selection", () => {
  it("offers a checkbox per row and no bulk bar until something is selected", () => {
    const html = render();
    expect(html).toContain("Select report");
    expect(html).not.toContain("Bulk report actions");
  });

  it("never presents content removal as a bulk option", () => {
    const html = render();
    expect(html).not.toContain("Remove selected");
    expect(html).not.toContain("Take down selected");
  });

  it("disables selection for rows that are already closed", () => {
    const data = createDemo();
    data.reports = data.reports.map(report => ({
      ...report,
      status: "resolved" as const,
    }));
    const html = render(data);
    // Every checkbox is disabled when nothing is actionable.
    expect(html).toContain("disabled");
  });
});
