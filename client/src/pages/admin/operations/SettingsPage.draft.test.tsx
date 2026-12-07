// Author: Grok
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import type { AdminSnapshot } from "@shared/admin";
import { SettingsPage } from "./SettingsPage";

function page(data: AdminSnapshot) {
  return (
    <SettingsPage
      data={data}
      can={() => true}
      runAction={vi.fn().mockResolvedValue(undefined)}
      busy={false}
      error=""
      refresh={vi.fn()}
    />
  );
}
describe("Settings draft synchronization", () => {
  it("adopts new authoritative settings only while clean, then preserves the operator's draft across later snapshot updates", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    const view = render(page(data));
    const next = {
      ...data,
      settings: { ...data.settings, appName: "Fresh saved brand" },
    };
    view.rerender(page(next));
    const field = screen.getByRole("textbox", {
      name: "Application name",
    }) as HTMLInputElement;
    expect(field.value).toBe("Fresh saved brand");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    await user.clear(field);
    await user.type(field, "Operator draft");
    view.rerender(
      page({
        ...next,
        settings: { ...next.settings, appName: "Another saved brand" },
      })
    );
    expect(field.value).toBe("Operator draft");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("resets a draft for a different operator ID even if compatibility actor ID and mode are unchanged", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    const view = render(page(data));
    const field = screen.getByRole("textbox", {
      name: "Application name",
    }) as HTMLInputElement;
    await user.clear(field);
    await user.type(field, "Old operator draft");
    const next = {
      ...data,
      actor: { ...data.actor, operatorId: "synthetic-new-operator" },
      settings: { ...data.settings, appName: "New account saved brand" },
    };
    view.rerender(page(next));
    expect(field.value).toBe("New account saved brand");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });
});
