// @vitest-environment jsdom
// Author: Grok
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AppParityPanel } from "../../client/src/admin/AppParityPanel";
import {
  appParitySummary,
  type AppCapabilityMapping,
} from "../../shared/app-parity";
import inventory from "../../shared/app-capabilities.generated.json";

afterEach(cleanup);
const mappings: AppCapabilityMapping[] = inventory.capabilities.map(item => ({
  id: item.id,
  domain: item.path.startsWith("social.") ? "Social" : "Other",
  disposition: "protected-consumer-boundary",
  counterpart: "Synthetic private boundary",
  reason: "No access to private consumer state is granted by classification.",
}));

describe("app/admin parity coverage disclosure", () => {
  it("shows exact counts and keeps deployment/provider proof explicitly unverified", () => {
    render(
      React.createElement(AppParityPanel, {
        summary: appParitySummary(mappings),
        mappings,
      })
    );
    expect(
      screen.getByRole("heading", { name: "App / admin coverage" })
    ).toBeTruthy();
    // Counts come from the mapping set, never a literal that can drift.
    expect(
      screen.getByText(`${mappings.length} / ${mappings.length}`)
    ).toBeTruthy();
    expect(screen.getByText("27 / 27")).toBeTruthy();
    expect(
      screen.getByText(
        /Deployed two-application parity and real-session\/provider behavior have not been certified/
      )
    ).toBeTruthy();
    expect(screen.getByText(/Classification does not grant/)).toBeTruthy();
  });

  it("supports keyboard-compatible filtering and an explicit no-match state", async () => {
    const user = userEvent.setup();
    render(
      React.createElement(AppParityPanel, {
        summary: appParitySummary(mappings),
        mappings,
      })
    );
    await user.click(screen.getByText("Inspect all capability mappings"));
    await user.type(
      screen.getByRole("searchbox", { name: "Filter capability mappings" }),
      "social.messages"
    );
    expect(
      screen.getByText(`1 of ${mappings.length} mappings shown.`)
    ).toBeTruthy();
    expect(screen.getByText("social.messages")).toBeTruthy();
    await user.clear(
      screen.getByRole("searchbox", { name: "Filter capability mappings" })
    );
    await user.type(
      screen.getByRole("searchbox", { name: "Filter capability mappings" }),
      "no-such-capability"
    );
    expect(screen.getByText(/No mappings match this filter/)).toBeTruthy();
  });
});
