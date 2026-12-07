// Author: Grok
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AdminSnapshot } from "@shared/admin";
import { createDemo } from "@/admin/demo";
import { SettingsPage } from "./SettingsPage";

const contract = "circles-feature-settings-v2-admission" as const;
function live(ready?: boolean): AdminSnapshot {
  const data = createDemo();
  return {
    ...data,
    connection: { ...data.connection, mode: "live" },
    featureSettings: ready === undefined ? undefined : { ready, contract },
  };
}
function page(
  data: AdminSnapshot,
  runAction = vi.fn().mockResolvedValue(undefined),
  canSave = true
) {
  return (
    <SettingsPage
      data={data}
      can={() => canSave}
      runAction={runAction}
      busy={false}
      error=""
      refresh={vi.fn()}
    />
  );
}
function controls() {
  return [
    screen.getByRole("spinbutton", { name: /Maximum upload size/ }),
    ...screen.getAllByRole("checkbox"),
  ];
}
describe("rendered feature-settings advisory readiness", () => {
  it.each([undefined, false])(
    "fails closed for missing/unaccepted live readiness %s while retaining branding",
    ready => {
      render(page(live(ready)));
      expect(controls()).toHaveLength(5);
      for (const control of controls())
        expect((control as HTMLInputElement).disabled).toBe(true);
      expect(
        (
          screen.getByRole("textbox", {
            name: "Application name",
          }) as HTMLInputElement
        ).readOnly
      ).toBe(false);
      expect(screen.getByText(/Feature controls are unavailable/)).toBeTruthy();
      expect(
        (
          screen.getByRole("spinbutton", {
            name: /Report threshold/,
          }) as HTMLInputElement
        ).readOnly
      ).toBe(true);
    }
  );
  it("unlocks only with explicit ready true and settings.update authority", () => {
    const data = live(true);
    const view = render(page(data));
    for (const control of controls())
      expect((control as HTMLInputElement).disabled).toBe(false);
    view.rerender(page(data, undefined, false));
    for (const control of controls())
      expect((control as HTMLInputElement).disabled).toBe(true);
    expect(
      (
        screen.getByRole("spinbutton", {
          name: /Report threshold/,
        }) as HTMLInputElement
      ).readOnly
    ).toBe(true);
  });
  it("keeps isolated demo feature editing without inventing live acceptance", () => {
    render(page(createDemo()));
    for (const control of controls())
      expect((control as HTMLInputElement).disabled).toBe(false);
    expect(
      screen.getByText("Demo changes are written to the demo workspace only.")
    ).toBeTruthy();
  });
  it("uses integer 1–20 MiB copy and admission/recheck wording", () => {
    render(page(live(true)));
    const cap = screen.getByRole("spinbutton", {
      name: /Maximum upload size/,
    }) as HTMLInputElement;
    expect([cap.min, cap.max, cap.step]).toEqual(["1", "20", "1"]);
    expect(screen.getByText("MiB")).toBeTruthy();
    expect(
      screen.getByText(/integer 1–20 MiB of verified payload bytes/)
    ).toBeTruthy();
    expect(
      screen.getByText(/not cancellation of already admitted work/)
    ).toBeTruthy();
    expect(screen.getByText(/existing sign-in is unchanged/)).toBeTruthy();
    expect(screen.getByText(/Deny fresh social mutation/)).toBeTruthy();
  });
  it("resets all five fields on submit after readiness is lost, preserving a branding draft", async () => {
    const user = userEvent.setup();
    const data = live(true);
    const runAction = vi.fn().mockResolvedValue(undefined);
    const view = render(page(data, runAction));
    for (const toggle of screen.getAllByRole("checkbox"))
      await user.click(toggle);
    const cap = screen.getByRole("spinbutton", { name: /Maximum upload size/ });
    await user.clear(cap);
    await user.type(cap, "1");
    await user.type(
      screen.getByRole("textbox", { name: "Application name" }),
      " branding"
    );
    const fresh = { ...data, featureSettings: { ready: false, contract } };
    view.rerender(page(fresh, runAction));
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(runAction).toHaveBeenCalledOnce();
    expect(runAction.mock.calls[0][0].value).toEqual({
      ...data.settings,
      appName: `${data.settings.appName} branding`,
    });
    expect(screen.getByText(/Settings saved/)).toBeTruthy();
  });
  it("submits changed features when ready and preserves permanent threshold reset", async () => {
    const user = userEvent.setup();
    const data = live(true);
    const runAction = vi.fn().mockResolvedValue(undefined);
    render(page(data, runAction));
    await user.click(screen.getAllByRole("checkbox")[0]);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(runAction.mock.calls[0][0].value).toEqual({
      ...data.settings,
      registrationsOpen: !data.settings.registrationsOpen,
    });
  });
  it("preserves feature draft on recoverable readiness change but resets for a new account", async () => {
    const user = userEvent.setup();
    const data = live(true);
    const view = render(page(data));
    const first = screen.getAllByRole("checkbox")[0] as HTMLInputElement;
    await user.click(first);
    const changed = first.checked;
    view.rerender(
      page({ ...data, featureSettings: { ready: false, contract } })
    );
    expect(first.checked).toBe(changed);
    view.rerender(
      page({
        ...data,
        actor: { ...data.actor, operatorId: "another-synthetic-operator" },
      })
    );
    expect(first.checked).toBe(data.settings.registrationsOpen);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });
  it("keeps API rejection visible without advertising a saved draft", async () => {
    const user = userEvent.setup();
    const data = live(true);
    const runAction = vi
      .fn()
      .mockRejectedValue(new Error("Server readiness changed"));
    const view = render(page(data, runAction));
    await user.click(screen.getAllByRole("checkbox")[0]);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    view.rerender(
      <SettingsPage
        data={data}
        can={() => true}
        runAction={runAction}
        busy={false}
        error="Feature setting updates are unavailable until external integration is verified"
        refresh={vi.fn()}
      />
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/Settings saved/)).toBeNull();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });
});
