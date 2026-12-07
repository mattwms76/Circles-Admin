// Author: Grok
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { isChunkLoadError } from "@/lib/lazy-with-reload";
import { ChunkBoundary } from "./ChunkBoundary";

function Broken(): never {
  throw new TypeError(
    "Failed to fetch dynamically imported module: /src/admin/SupabaseLogin.tsx"
  );
}

describe("ChunkBoundary", () => {
  it("keeps a failed chunk inside its panel with a reload action", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <div>
        <p>Rest of the dialog</p>
        <ChunkBoundary label="Secure sign-in">
          <Broken />
        </ChunkBoundary>
      </div>
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Secure sign-in could not load."
    );
    expect(screen.getByRole("button", { name: /Reload page/ })).toBeTruthy();
    expect(screen.getByText("Rest of the dialog")).toBeTruthy();
    quiet.mockRestore();
  });
});

describe("isChunkLoadError", () => {
  it("recognises chunk load failures across browsers", () => {
    expect(
      isChunkLoadError(
        new TypeError("Failed to fetch dynamically imported module: /a.js")
      )
    ).toBe(true);
    expect(
      isChunkLoadError(new TypeError("Importing a module script failed."))
    ).toBe(true);
    expect(isChunkLoadError(new Error("Cannot read properties of null"))).toBe(
      false
    );
  });
});
