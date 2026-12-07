// Author: Grok
import { describe, expect, it } from "vitest";
import {
  SAVED_VIEW_LIMITS,
  validateSavedView,
} from "../../shared/enhancements/saved-views";

function savedView(overrides: Record<string, unknown> = {}) {
  return {
    id: "saved-view",
    name: "Saved view",
    table: "circles",
    q: "open",
    scope: "",
    limit: 25,
    ...overrides,
  };
}

describe("saved-view query normalization", () => {
  it("trims searchable queries only after enforcing the existing raw code-point bound", () => {
    expect(validateSavedView(savedView({ q: " saved %_\\ " }))).toEqual({
      ok: true,
      value: expect.objectContaining({ q: "saved %_\\" }),
    });
    expect(
      validateSavedView({
        ...savedView(),
        q: " ".repeat(SAVED_VIEW_LIMITS.maxQueryCodePoints + 1),
      })
    ).toMatchObject({ ok: false });
  });

  it("always clears aggregate queries without broadening the persisted preference shape", () => {
    expect(
      validateSavedView(
        savedView({ table: "activityItems", q: " legacy whitespace " })
      )
    ).toEqual({
      ok: true,
      value: expect.objectContaining({ table: "activityItems", q: "" }),
    });
    expect(
      validateSavedView(savedView({ table: "socialUploads", q: "needle" }))
    ).toEqual({
      ok: true,
      value: expect.objectContaining({ table: "socialUploads", q: "" }),
    });
  });
});
