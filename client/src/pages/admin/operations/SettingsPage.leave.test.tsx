// Author: Grok
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation } from "wouter";
import { createDemo } from "@/admin/demo";
import { NavigationGuard } from "@/admin/navigation-guard";
import { SettingsPage } from "./SettingsPage";

const data = createDemo();
function RoutedSettings() {
  const [location] = useLocation();
  return location === "/settings" ? (
    <SettingsPage
      data={data}
      can={() => true}
      runAction={vi.fn().mockResolvedValue(undefined)}
      busy={false}
      error=""
      refresh={vi.fn().mockResolvedValue(undefined)}
    />
  ) : (
    <h2>Destination: {location}</h2>
  );
}
function renderSettings() {
  return render(
    <NavigationGuard>
      <a href="/audit">Audit log elsewhere</a>
      <RoutedSettings />
    </NavigationGuard>
  );
}
describe("Settings anchor navigation guard", () => {
  beforeEach(() => window.history.replaceState({}, "", "/settings"));
  afterEach(cleanup);

  it("holds an unsaved leave behind the custom app dialog without a native prompt", async () => {
    const native = vi.spyOn(window, "confirm");
    const user = userEvent.setup();
    renderSettings();
    await user.type(screen.getByLabelText("Application name"), " edited");
    await user.click(screen.getByRole("link", { name: "Audit log elsewhere" }));
    expect(native).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("dialog", { name: "Discard unsaved settings?" })
    ).toBeTruthy();
    expect(window.location.pathname).toBe("/settings");
  });

  it("keeps the same mounted draft when the operator chooses Keep editing", async () => {
    const user = userEvent.setup();
    renderSettings();
    const field = screen.getByLabelText("Application name") as HTMLInputElement;
    await user.type(field, " edited");
    await user.click(screen.getByRole("link", { name: "Audit log elsewhere" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Discard unsaved settings?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" })
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("Application name")).toBe(field);
    expect(field.value).toBe(`${data.settings.appName} edited`);
    expect(window.location.pathname).toBe("/settings");
  });

  it("navigates once to the captured destination after Discard and leave", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.type(screen.getByLabelText("Application name"), " edited");
    await user.click(screen.getByRole("link", { name: "Audit log elsewhere" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Discard unsaved settings?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Discard and leave" })
    );
    await waitFor(() => expect(window.location.pathname).toBe("/audit"));
    expect(
      screen.getByRole("heading", { name: "Destination: /audit" })
    ).toBeTruthy();
    expect(screen.queryByLabelText("Application name")).toBeNull();
  });
});
