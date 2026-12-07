// Author: Grok
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import type { MobileTable, NativeAction } from "@shared/parity";
import { canNativeAct } from "@shared/parity";
import { requiresNativeStepUp } from "@shared/step-up-policy";
import { NativeActionEditor } from "./native-action-editor";
import { actionAvailableForRow, type Row } from "./model";

type ProductAction = "user.verification" | "circle.pause";
const actor = {
  ...createDemo().actor,
  id: "7",
  operatorId: "operator-one",
  role: "admin" as const,
};
function editor(action: ProductAction, row: Row, table: MobileTable) {
  const onApply = vi
    .fn<(value: NativeAction, requestId: string) => Promise<void>>()
    .mockResolvedValue();
  const onOpenChange = vi.fn();
  const props = {
    open: true,
    onOpenChange,
    action,
    row,
    table,
    scope: "",
    actor,
    onApply,
  };
  return {
    ...render(<NativeActionEditor {...props} />),
    props,
    onApply,
    onOpenChange,
  };
}
async function confirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: "Review source action" })
  );
  const dialog = screen.getByRole("dialog", { name: /^Confirm / });
  await user.type(
    within(dialog).getByRole("textbox", { name: "Reason for this action" }),
    "Reviewed synthetic product request"
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Apply source action" })
  );
}

describe("approved product native editor (rendered controls, no provider proof)", () => {
  it("uses the returned directory ID and a desired boolean for an operator badge", async () => {
    const user = userEvent.setup();
    const result = editor(
      "user.verification",
      { id: 42, userId: 99, operatorVerified: false },
      "users"
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Operator-approved badge" }),
      "true"
    );
    await confirm(user);
    expect(result.onApply).toHaveBeenCalledWith(
      {
        type: "user.verification",
        userId: "42",
        value: true,
        note: "Reviewed synthetic product request",
      },
      expect.any(String)
    );
  });
  it("can request badge removal without changing authentication or roles", async () => {
    const user = userEvent.setup();
    const result = editor(
      "user.verification",
      { id: 42, operatorVerified: true },
      "users"
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Operator-approved badge" }),
      "false"
    );
    await confirm(user);
    expect(result.onApply.mock.calls[0][0]).toEqual({
      type: "user.verification",
      userId: "42",
      value: false,
      note: "Reviewed synthetic product request",
    });
  });
  it("submits exact-circle pause and describes post-commit provider limits", async () => {
    const user = userEvent.setup();
    const result = editor("circle.pause", { id: 3, paused: false }, "circles");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Circle activity" }),
      "true"
    );
    await confirm(user);
    expect(result.onApply.mock.calls[0][0]).toEqual({
      type: "circle.pause",
      circleId: "3",
      value: true,
      note: "Reviewed synthetic product request",
    });
  });
  it.each([null, undefined, "false", 0])(
    "does not offer product controls for uncertified state %s",
    state => {
      expect(
        actionAvailableForRow("user.verification", {
          id: 42,
          operatorVerified: state,
        })
      ).toBe(false);
      expect(
        actionAvailableForRow("circle.pause", { id: 3, paused: state })
      ).toBe(false);
    }
  );
  it("refuses a crafted missing-state editor rather than treating unknown as false", async () => {
    const user = userEvent.setup();
    const result = editor("circle.pause", { id: 3 }, "circles");
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    expect(screen.getByRole("alert").textContent).toContain("unavailable");
    expect(result.onApply).not.toHaveBeenCalled();
  });
  it("refuses self approval in the rendered editor", async () => {
    const user = userEvent.setup();
    const result = editor(
      "user.verification",
      { id: 7, operatorVerified: false },
      "users"
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Operator-approved badge" }),
      "true"
    );
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "own operator badge"
    );
    expect(result.onApply).not.toHaveBeenCalled();
  });
  it("suppresses a late old-account completion", async () => {
    const user = userEvent.setup();
    const result = editor("circle.pause", { id: 3, paused: false }, "circles");
    let finish!: () => void;
    result.onApply.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    await confirm(user);
    result.rerender(
      <NativeActionEditor
        {...result.props}
        actor={{ ...actor, id: "8", operatorId: "operator-two" }}
      />
    );
    await act(async () => finish());
    expect(result.onOpenChange).not.toHaveBeenCalled();
  });
  it.each(["user.verification", "circle.pause"] as const)(
    "requires fresh step-up and never grants moderator authority for %s",
    action => {
      expect(requiresNativeStepUp(action)).toBe(true);
      expect(canNativeAct("admin", action)).toBe(true);
      expect(canNativeAct("owner", action)).toBe(true);
      expect(canNativeAct("moderator", action)).toBe(false);
      expect(canNativeAct("analyst", action)).toBe(false);
    }
  );
});
