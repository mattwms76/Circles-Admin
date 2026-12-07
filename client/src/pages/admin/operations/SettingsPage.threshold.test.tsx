// Author: Grok
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AdminSnapshot } from "@shared/admin";
import { createDemo } from "@/admin/demo";
import { SettingsPage } from "./SettingsPage";
const contract = "circles-report-review-threshold-v1" as const;
function live(ready?: boolean): AdminSnapshot {
  const data = createDemo();
  return {
    ...data,
    connection: { ...data.connection, mode: "live" },
    reportThresholdReadiness:
      ready === undefined ? undefined : { ready, contract },
  };
}
function page(
  data: AdminSnapshot,
  runAction = vi.fn().mockResolvedValue(undefined),
  canSave = true,
  error = ""
) {
  return (
    <SettingsPage
      data={data}
      can={() => canSave}
      runAction={runAction}
      busy={false}
      error={error}
      refresh={vi.fn()}
    />
  );
}
function threshold() {
  return screen.getByRole("spinbutton", {
    name: "Report threshold",
  }) as HTMLInputElement;
}
describe("G07 accessible Settings human-review threshold", () => {
  it.each([undefined, false])(
    "keeps missing/unavailable readiness %s locked without blocking branding",
    ready => {
      render(page(live(ready)));
      expect(threshold().readOnly).toBe(true);
      expect(
        (
          screen.getByRole("textbox", {
            name: "Application name",
          }) as HTMLInputElement
        ).readOnly
      ).toBe(false);
      expect(threshold().getAttribute("aria-describedby")).toBe(
        "report-threshold-help"
      );
      expect(screen.getByText(/Threshold editing is unavailable/)).toBeTruthy();
    }
  );
  it("unlocks only threshold independently and leaves the five-setting G06 gate intact", () => {
    render(page(live(true)));
    expect(threshold().readOnly).toBe(false);
    expect([threshold().min, threshold().max, threshold().step]).toEqual([
      "1",
      "100",
      "1",
    ]);
    for (const input of screen.getAllByRole("checkbox"))
      expect((input as HTMLInputElement).disabled).toBe(true);
    expect(
      (
        screen.getByRole("spinbutton", {
          name: /Maximum upload size/,
        }) as HTMLInputElement
      ).disabled
    ).toBe(true);
    expect(
      screen.getByText(
        /No automatic removal, takedown or suspension; final decisions never reopen/
      )
    ).toBeTruthy();
  });
  it("retains read-only threshold without settings.update permission", () => {
    render(page(live(true), undefined, false));
    expect(threshold().readOnly).toBe(true);
  });
  it("submits integer threshold through ordinary settings.update and retains unrelated values", async () => {
    const user = userEvent.setup(),
      data = live(true),
      run = vi.fn().mockResolvedValue(undefined);
    render(page(data, run));
    await user.clear(threshold());
    await user.type(threshold(), "100");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][0]).toEqual({
      type: "settings.update",
      value: { ...data.settings, reportThreshold: 100 },
      note: "Platform configuration updated.",
    });
  });
  it.each(["0", "101", "1.5"])(
    "rejects invalid draft %s before action dispatch",
    value => {
      const run = vi.fn();
      render(page(live(true), run));
      fireEvent.change(threshold(), { target: { value } });
      fireEvent.submit(threshold().closest("form")!);
      expect(run).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toMatch(
        /integer between 1 and 100/
      );
    }
  );
  it("restores current source threshold on submit after readiness loss while retaining branding", async () => {
    const user = userEvent.setup(),
      data = live(true),
      run = vi.fn().mockResolvedValue(undefined);
    const view = render(page(data, run));
    await user.clear(threshold());
    await user.type(threshold(), "5");
    await user.type(
      screen.getByRole("textbox", { name: "Application name" }),
      " branded"
    );
    view.rerender(
      page(
        { ...data, reportThresholdReadiness: { ready: false, contract } },
        run
      )
    );
    expect(threshold().readOnly).toBe(true);
    expect(threshold().valueAsNumber).toBe(5);
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(run.mock.calls[0][0].value).toEqual({
      ...data.settings,
      appName: data.settings.appName + " branded",
    });
  });
  it("resets account-affine threshold draft and keeps recoverable rejection visible", async () => {
    const user = userEvent.setup(),
      data = live(true),
      run = vi.fn().mockRejectedValue(new Error("fresh check failed"));
    const view = render(page(data, run));
    await user.clear(threshold());
    await user.type(threshold(), "7");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    view.rerender(page(data, run, true, "Threshold readiness changed"));
    expect(screen.getByRole("alert").textContent).toBe(
      "Threshold readiness changed"
    );
    expect(screen.queryByText(/Settings saved/)).toBeNull();
    view.rerender(
      page(
        { ...data, actor: { ...data.actor, operatorId: "other-operator" } },
        run
      )
    );
    expect(threshold().value).toBe(String(data.settings.reportThreshold));
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });
  it("labels demo threshold writes source-free and allows local demonstration only", () => {
    render(page(createDemo()));
    expect(threshold().readOnly).toBe(false);
    expect(
      screen.getByText(/Demo threshold changes do not apply to source reports/)
    ).toBeTruthy();
  });
});
