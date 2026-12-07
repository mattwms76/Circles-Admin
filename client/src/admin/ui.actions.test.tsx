// Author: Grok
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ui";
import { ModerationConfirmationDialog } from "@/pages/admin/data-workspace/moderation-confirmation-dialog";

const summary = {
  operation: "Synthetic removal",
  targets: [
    { label: "Case ID", value: "91" },
    { label: "Post ID", value: "51" },
    { label: "Circle ID", value: "7" },
  ],
  changes: [{ label: "Decision", before: "open", after: "remove" }],
  consequence: "Source-reported consequence only.",
};

describe("shared final action gate", () => {
  it("shows optional permitted summary without changing trimmed audit reason or allowing pending dismissal", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Synthetic gate"
        description="Review exact record."
        confirmLabel="Apply synthetic change"
        summary={summary}
        onOpenChange={onOpenChange}
        onConfirm={onConfirm}
      />
    );
    expect(
      screen.getByRole("region", { name: "Final action review" }).textContent
    ).toContain("Case ID91");
    await user.type(
      screen.getByLabelText("Reason for this action"),
      "  Synthetic reason  "
    );
    await user.click(
      screen.getByRole("button", { name: "Apply synthetic change" })
    );
    await user.keyboard("{Escape}");
    await user.click(document.querySelector('[data-slot="dialog-overlay"]')!);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onConfirm).toHaveBeenCalledWith("Synthetic reason");
    await act(async () => finish());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each([
    { holds: true, expected: "Remove and hold 90 days" },
    { holds: false, expected: "Remove permanently" },
    { holds: undefined, expected: "Remove source post" },
  ])(
    "supports explicit legacy holds=$holds while unknown remains neutral",
    ({ holds, expected }) => {
      render(
        <ModerationConfirmationDialog
          open
          remove
          holds={holds}
          note=""
          description="Source consequence"
          summary={summary}
          onOpenChange={vi.fn()}
          onConfirm={vi.fn().mockResolvedValue(undefined)}
        />
      );
      expect(screen.getByRole("button", { name: expected })).not.toBeNull();
      expect(
        screen.getByRole("region", { name: "Final action review" }).textContent
      ).toContain("Post ID51");
      expect(
        screen.getByText("No source decision note will be stored.")
      ).not.toBeNull();
    }
  );

  it("explicit removalMode overrides a legacy flag and failure retains exact note", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn().mockRejectedValue(new Error("Synthetic denial"));
    render(
      <ModerationConfirmationDialog
        open
        remove
        holds={false}
        removalMode="hold"
        note="Reviewed 🌿"
        description="Source reports hold"
        summary={summary}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />
    );
    await user.click(
      screen.getByRole("button", { name: "Remove and hold 90 days" })
    );
    expect(screen.getByRole("alert").textContent).toBe("Synthetic denial");
    expect(screen.getByText("Reviewed 🌿")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Return to edit" })
    ).not.toBeNull();
  });
});
