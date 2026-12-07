// Author: Grok
import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  awaitNativeStepUp,
  cancelNativeStepUp,
  completeNativeStepUp,
} from "@/admin/native-step-up";
import {
  NativeActionEditor,
  type NativeActionEditorProps,
} from "./native-action-editor";

const actor: NativeActionEditorProps["actor"] = {
  id: "synthetic-actor",
  operatorId: "synthetic-operator",
  name: "Synthetic reviewer",
  role: "admin",
};
const profile = {
  userId: 42,
  name: "Source name",
  handle: "@source",
  bio: "Source bio",
};
const defaults: NativeActionEditorProps = {
  open: true,
  onOpenChange: () => {},
  action: "profile.correct",
  row: profile,
  table: "profiles",
  scope: "",
  actor,
  onApply: async () => {},
};

function Harness(props: NativeActionEditorProps) {
  const [open, setOpen] = React.useState(true);
  return (
    <main id="main-content" tabIndex={-1}>
      <button onClick={() => setOpen(true)}>Open editor</button>
      <NativeActionEditor
        {...props}
        open={open && props.open}
        onOpenChange={next => {
          props.onOpenChange(next);
          setOpen(next);
        }}
      />
    </main>
  );
}
function setup(overrides: Partial<NativeActionEditorProps> = {}) {
  const onApply = vi.fn().mockResolvedValue(undefined);
  const onOpenChange = vi.fn();
  const props = { ...defaults, onApply, onOpenChange, ...overrides };
  const view = render(<Harness {...props} />);
  return { ...view, props, onApply, onOpenChange };
}
function review() {
  return screen.getByRole("region", { name: "Final action review" });
}
async function reviewWithReason(
  user: ReturnType<typeof userEvent.setup>,
  reason = "Reviewed source correction"
) {
  await user.click(
    screen.getByRole("button", { name: "Review source action" })
  );
  await user.type(screen.getByLabelText("Reason for this action"), reason);
}

describe("native exact review and protected draft", () => {
  it("uses the returned profile user ID, normalized proposed values, and one modal", async () => {
    const user = userEvent.setup();
    const { onApply } = setup({
      row: {
        ...profile,
        id: 999,
        sessionFingerprint: "NEVER DISPLAY",
        email: "NEVER DISPLAY",
      },
    });
    fireEvent.change(screen.getByLabelText("Public name"), {
      target: { value: "  Proposed name  " },
    });
    fireEvent.change(screen.getByLabelText("Public bio"), {
      target: { value: "  Proposed bio  " },
    });
    await reviewWithReason(user, "  Exact source correction  ");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(review().textContent).toContain("profiles #42");
    expect(review().textContent).toContain("Source name");
    expect(review().textContent).toContain("Proposed name");
    expect(review().textContent).toContain("ID synthetic-operator");
    expect(review().textContent).not.toContain("999");
    expect(document.body.textContent).not.toContain("NEVER DISPLAY");
    await user.click(
      screen.getByRole("button", { name: "Save profile correction" })
    );
    await waitFor(() => expect(onApply).toHaveBeenCalledOnce());
    expect(onApply.mock.calls[0][0]).toEqual({
      type: "profile.correct",
      id: "42",
      value: { name: "Proposed name", handle: "@source", bio: "Proposed bio" },
      note: "Exact source correction",
    });
  });

  it.each(["Cancel", "Close", "Escape", "overlay"])(
    "guards dirty editor dismissal through %s and preserves on retain",
    async path => {
      const user = userEvent.setup();
      const { onOpenChange, onApply } = setup();
      await user.type(screen.getByLabelText("Public name"), " changed");
      if (path === "Escape") await user.keyboard("{Escape}");
      else if (path === "overlay")
        await user.click(
          document.querySelector('[data-slot="dialog-overlay"]')!
        );
      else await user.click(screen.getByRole("button", { name: path }));
      expect(
        screen.getByRole("heading", { name: "Discard unsaved action?" })
      ).not.toBeNull();
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(onOpenChange).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(
        (screen.getByLabelText("Public name") as HTMLInputElement).value
      ).toBe("Source name changed");
      expect(document.activeElement).toBe(screen.getByLabelText("Public name"));
      expect(onApply).not.toHaveBeenCalled();
    }
  );

  it("discard clears the draft, while a clean cancel does not ask to discard", async () => {
    const user = userEvent.setup();
    const { onApply } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    await user.type(screen.getByLabelText("Public name"), " changed");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    expect(
      (screen.getByLabelText("Public name") as HTMLInputElement).value
    ).toBe("Source name");
    expect(onApply).not.toHaveBeenCalled();
  });

  it.each(["Return to edit", "Close", "Escape", "overlay"])(
    "cancelling review via %s retains edited values and audit reason",
    async path => {
      const user = userEvent.setup();
      setup();
      await user.type(screen.getByLabelText("Public name"), " changed");
      await reviewWithReason(user);
      if (path === "Escape") await user.keyboard("{Escape}");
      else if (path === "overlay")
        await user.click(
          document.querySelector('[data-slot="dialog-overlay"]')!
        );
      else await user.click(screen.getByRole("button", { name: path }));
      expect(
        screen.queryByRole("heading", { name: "Discard unsaved action?" })
      ).toBeNull();
      expect(
        (screen.getByLabelText("Public name") as HTMLInputElement).value
      ).toBe("Source name changed");
      expect(document.activeElement).toBe(screen.getByLabelText("Public name"));
      await user.click(
        screen.getByRole("button", { name: "Review source action" })
      );
      expect(
        (screen.getByLabelText("Reason for this action") as HTMLTextAreaElement)
          .value
      ).toBe("Reviewed source correction");
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    }
  );

  it("Escape from discard returns to the same draft without closing the outer editor", async () => {
    const user = userEvent.setup();
    const { onOpenChange } = setup();
    await user.type(screen.getByLabelText("Public bio"), " draft");
    await user.keyboard("{Escape}");
    await user.keyboard("{Escape}");
    expect(
      (screen.getByLabelText("Public bio") as HTMLTextAreaElement).value
    ).toBe("Source bio draft");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it.each(["account", "role", "scope", "record", "closed"])(
    "clears sensitive draft immediately on %s changes without asking to discard",
    async change => {
      const user = userEvent.setup();
      const { props, rerender } = setup();
      await user.type(screen.getByLabelText("Public name"), " private draft");
      const next = { ...props };
      if (change === "account")
        next.actor = {
          ...actor,
          id: "next-actor",
          operatorId: "next-operator",
        };
      if (change === "role") next.actor = { ...actor, role: "owner" };
      if (change === "scope") next.scope = "different-scope";
      if (change === "record") next.row = { ...profile, userId: 43 };
      if (change === "closed") next.open = false;
      rerender(<Harness {...next} />);
      if (change === "closed") {
        rerender(<Harness {...props} />);
      }
      expect(
        screen.queryByRole("heading", { name: "Discard unsaved action?" })
      ).toBeNull();
      expect(
        (screen.getByLabelText("Public name") as HTMLInputElement).value
      ).toBe("Source name");
    }
  );

  it("retains a same-context draft across fresh row objects and reviews the current before value", async () => {
    const user = userEvent.setup();
    const { props, rerender } = setup();
    await user.type(screen.getByLabelText("Public name"), " draft");
    rerender(
      <Harness {...props} row={{ ...profile, name: "Refreshed source name" }} />
    );
    await reviewWithReason(user);
    expect(review().textContent).toContain("Before: Refreshed source name");
    expect(review().textContent).toContain("After: Source name draft");
  });

  it("reuses an identical request ID on retry but renews it after edited payload", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn().mockRejectedValue(new Error("Synthetic rejection"));
    setup({ onApply });
    await reviewWithReason(user);
    await user.click(
      screen.getByRole("button", { name: "Save profile correction" })
    );
    await screen.findByRole("alert");
    await user.click(
      screen.getByRole("button", { name: "Save profile correction" })
    );
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(onApply.mock.calls[0]).toEqual(onApply.mock.calls[1]);
    await user.click(screen.getByRole("button", { name: "Return to edit" }));
    await user.type(screen.getByLabelText("Public name"), " updated");
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    await user.click(
      screen.getByRole("button", { name: "Save profile correction" })
    );
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(3));
    expect(onApply.mock.calls[2][1]).not.toBe(onApply.mock.calls[0][1]);
    expect(review().textContent).toContain("Source name updated");
  });

  it("does not dismiss or duplicate-submit a pending action", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const onApply = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    setup({ onApply });
    await reviewWithReason(user);
    const button = screen.getByRole("button", {
      name: "Save profile correction",
    });
    await user.click(button);
    await user.keyboard("{Escape}");
    await user.click(document.querySelector('[data-slot="dialog-overlay"]')!);
    await user.click(button);
    expect(onApply).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Return to edit" })
        .hasAttribute("disabled")
    ).toBe(true);
    expect(review()).not.toBeNull();
    await act(async () => finish());
  });

  it("clears old-account completion effects rather than closing the new account's editor", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const onApply = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    const { props, rerender, onOpenChange } = setup({ onApply });
    await reviewWithReason(user);
    await user.click(
      screen.getByRole("button", { name: "Save profile correction" })
    );
    rerender(
      <Harness
        {...props}
        actor={{ ...actor, id: "new", operatorId: "new-operator" }}
      />
    );
    await act(async () => finish());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText("Public name") as HTMLInputElement).value
    ).toBe("Source name");
  });
});

describe("native console permission loss", () => {
  it("unmounts the draft without a guard and does not resurrect it after permission returns", async () => {
    const user = userEvent.setup();
    const { props, rerender } = setup();
    await user.type(screen.getByLabelText("Public name"), " private draft");
    rerender(<Harness {...props} actor={{ ...actor, role: "analyst" }} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<Harness {...props} />);
    expect(
      (screen.getByLabelText("Public name") as HTMLInputElement).value
    ).toBe("Source name");
  });
});

describe("native source-specific review", () => {
  it("reviews Unicode welcome/rules and exact circle payload without changing the pin", async () => {
    const user = userEvent.setup();
    const { onApply } = setup({
      action: "circle.home",
      row: {
        id: 7,
        name: "Synthetic circle",
        welcomeMessage: "Before welcome",
        rules: ["Before rule"],
        pinnedPostId: 90,
      },
      table: "circles",
      scope: "7",
    });
    fireEvent.change(screen.getByLabelText("Welcome text"), {
      target: { value: "  Hello 🌿  " },
    });
    fireEvent.change(screen.getByLabelText("Rule 1"), {
      target: { value: "  Respect 🌿  " },
    });
    await reviewWithReason(user);
    expect(review().textContent).toContain("Circle ID7");
    expect(review().textContent).toContain("Before welcome");
    expect(review().textContent).toContain("Hello 🌿");
    expect(review().textContent).toContain("1. Respect 🌿");
    await user.click(
      screen.getByRole("button", { name: "Save welcome text and rules" })
    );
    expect(onApply.mock.calls[0][0]).toEqual({
      type: "circle.home",
      circleId: "7",
      value: { welcomeMessage: "  Hello 🌿  ", rules: ["Respect 🌿"] },
      note: "Reviewed source correction",
    });
  });

  it.each([true, false])(
    "reviews the selected pin/clear payload (clear=%s)",
    async clear => {
      const user = userEvent.setup();
      const { onApply } = setup({
        action: "circle.pin",
        table: "circles",
        scope: "7",
        row: { id: 7, name: "Synthetic circle", pinnedPostId: 12 },
      });
      fireEvent.change(screen.getByLabelText("Pinned post ID"), {
        target: { value: clear ? "" : "88" },
      });
      await reviewWithReason(user);
      expect(review().textContent).toContain("Before: 12");
      expect(review().textContent).toContain(
        clear ? "Clear pinned post" : "After: 88"
      );
      await user.click(
        screen.getByRole("button", {
          name: clear ? "Clear pinned post" : "Pin selected post",
        })
      );
      expect(onApply.mock.calls[0][0]).toMatchObject({
        type: "circle.pin",
        circleId: "7",
        value: clear ? null : "88",
      });
    }
  );

  it("reviews exact membership record/user/circle and desired role", async () => {
    const user = userEvent.setup();
    const { onApply } = setup({
      action: "membership.role",
      table: "memberships",
      scope: "7",
      row: {
        id: 913,
        userId: 42,
        circleId: 7,
        name: "Synthetic member",
        handle: "@member",
        role: "member",
      },
    });
    await user.selectOptions(
      screen.getByLabelText("Source membership role"),
      "moderator"
    );
    await reviewWithReason(user);
    expect(review().textContent).toContain("913");
    expect(review().textContent).toContain("42");
    expect(review().textContent).toContain("Before: member");
    expect(review().textContent).toContain("After: moderator");
    await user.click(
      screen.getByRole("button", { name: "Set role to moderator" })
    );
    expect(onApply.mock.calls[0][0]).toMatchObject({
      type: "membership.role",
      circleId: "7",
      userId: "42",
      value: "moderator",
    });
  });

  it.each(["hold", "delete", "unknown"])(
    "review repeats exact case/post/circle and only supported %s consequence",
    async mode => {
      const user = userEvent.setup();
      const { onApply } = setup({
        action: "moderation.resolve",
        table: "moderationCases",
        scope: "7",
        row: {
          id: 99,
          circleId: 7,
          postId: 123,
          sourcePostId: 124,
          status: "open",
          removalMode: mode,
        },
      });
      await user.selectOptions(
        screen.getByLabelText("Source resolution"),
        "remove"
      );
      fireEvent.change(screen.getByLabelText("Resolution note (optional)"), {
        target: { value: "  Synthetic decision 🌿  " },
      });
      await user.click(
        screen.getByRole("button", { name: "Review source action" })
      );
      expect(review().textContent).toContain("Case ID99");
      expect(review().textContent).toContain("Post ID123");
      expect(review().textContent).toContain("Circle ID7");
      expect(review().textContent).toContain("remove → removed");
      const finalLabel =
        mode === "hold"
          ? "Remove and hold 90 days"
          : mode === "delete"
            ? "Remove permanently"
            : "Remove source post";
      if (mode === "hold")
        expect(review().textContent).toContain("90-day hold");
      if (mode === "delete")
        expect(review().textContent).toContain("irreversible removal");
      if (mode === "unknown")
        expect(review().textContent).toContain(
          "does not specify the removal mode"
        );
      await user.click(screen.getByRole("button", { name: finalLabel }));
      expect(onApply.mock.calls[0][0]).toEqual({
        type: "moderation.resolve",
        circleId: "7",
        id: "99",
        value: "remove",
        note: "Synthetic decision 🌿",
      });
    }
  );

  it("keeps optional notes blank and accepts 500 Unicode code points, rejecting 501", async () => {
    const user = userEvent.setup();
    const { onApply } = setup({
      action: "moderation.resolve",
      table: "moderationCases",
      scope: "7",
      row: { id: 99, circleId: 7, postId: 123, status: "open" },
    });
    fireEvent.change(screen.getByLabelText("Resolution note (optional)"), {
      target: { value: "🌿".repeat(501) },
    });
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    expect(screen.getByRole("alert").textContent).toContain("500 code points");
    fireEvent.change(screen.getByLabelText("Resolution note (optional)"), {
      target: { value: "🌿".repeat(500) },
    });
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    await user.click(screen.getByRole("button", { name: "Return to edit" }));
    expect(
      (
        screen.getByLabelText(
          "Resolution note (optional)"
        ) as HTMLTextAreaElement
      ).value
    ).toBe("🌿".repeat(500));
    fireEvent.change(screen.getByLabelText("Resolution note (optional)"), {
      target: { value: "   " },
    });
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    expect(within(review()).getByText(/keep → kept/)).not.toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Keep post and resolve case" })
    );
    expect(onApply.mock.calls[0][0].note).toBe("");
  });

  it("rechecks latest case state at submission without sending a stale decision", async () => {
    const user = userEvent.setup();
    const row = {
      id: 99,
      circleId: 7,
      postId: 123,
      status: "open",
      removalMode: "hold",
    };
    const { props, rerender, onApply } = setup({
      action: "moderation.resolve",
      table: "moderationCases",
      scope: "7",
      row,
    });
    await user.click(
      screen.getByRole("button", { name: "Review source action" })
    );
    rerender(<Harness {...props} row={{ ...row, status: "kept" }} />);
    await user.click(
      screen.getByRole("button", { name: "Keep post and resolve case" })
    );
    expect(screen.getByRole("alert").textContent).toContain("status open");
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe("native re-verification stage (synthetic in-memory waiter, no provider)", () => {
  it.each(["cancel", "complete"])(
    "retains exact payload/retry context while yielding the modal to step-up (%s)",
    async outcome => {
      const user = userEvent.setup();
      const retry = vi.fn().mockResolvedValue(undefined);
      const onApply = vi
        .fn()
        .mockImplementationOnce(() => awaitNativeStepUp(retry))
        .mockResolvedValue(undefined);
      setup({
        action: "user.suspend",
        table: "users",
        row: { id: 42, name: "Synthetic member", suspended: false },
        onApply,
      });
      await reviewWithReason(user, "Synthetic safety review");
      await user.click(screen.getByRole("button", { name: "Suspend account" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      const submitted = onApply.mock.calls[0];
      expect(submitted[0]).toEqual({
        type: "user.suspend",
        userId: "42",
        note: "Synthetic safety review",
      });
      if (outcome === "cancel") {
        await act(async () => cancelNativeStepUp());
        await screen.findByRole("alert");
        expect(review().textContent).toContain("users #42");
        expect(
          (
            screen.getByLabelText(
              "Reason for this action"
            ) as HTMLTextAreaElement
          ).value
        ).toBe("Synthetic safety review");
        await user.click(
          screen.getByRole("button", { name: "Suspend account" })
        );
        expect(onApply.mock.calls[1]).toEqual(submitted);
        expect(retry).not.toHaveBeenCalled();
      } else {
        await act(async () => completeNativeStepUp("synthetic-only-token"));
        expect(retry).toHaveBeenCalledWith("synthetic-only-token");
        expect(onApply).toHaveBeenCalledOnce();
        expect(screen.queryByRole("dialog")).toBeNull();
      }
    }
  );
});
