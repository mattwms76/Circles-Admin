// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModerationTrend } from "../../client/src/pages/admin/ModerationTrend";

const apiMock = vi.hoisted(() => vi.fn(async () => ({ days: [] })));
vi.mock("@/admin/useAdmin", () => ({ api: apiMock }));

describe("moderation trend", () => {
  it("renders a loading line before data arrives", () => {
    const html = renderToStaticMarkup(createElement(ModerationTrend));
    expect(html).toContain("Loading decision history");
  });
});
