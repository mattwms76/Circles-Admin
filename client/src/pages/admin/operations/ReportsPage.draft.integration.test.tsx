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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo } from "@/admin/demo";
import { ReportsPage } from "./ReportsPage";
import type { PageProps } from "./shared";

const originalDraft = "Original synthetic reviewer note";
const finalDraft = "New final-review synthetic note";
const guardTitle = "Discard unsaved reviewer note?";
type User = ReturnType<typeof userEvent.setup>;
type Dismissal = "Close" | "Cancel" | "Escape" | "outside";

function renderReport(overrides: Partial<PageProps> = {}) {
  const runAction = vi.fn(async () => {});
  const props: PageProps = {
    data: createDemo(),
    search: "",
    can: () => true,
    runAction,
    busy: false,
    error: "",
    refresh: vi.fn(async () => {}),
    ...overrides,
  };
  const view = render(<ReportsPage {...props} />);
  return { ...view, props, runAction };
}

function noteValue(name = "Reviewer note") {
  return (screen.getByRole("textbox", { name }) as HTMLTextAreaElement).value;
}

async function dismiss(user: User, path: Dismissal) {
  if (path === "Escape") await user.keyboard("{Escape}");
  else if (path === "outside") {
    // Exercise Radix's actual outside-pointer dismissal, not a mocked callback.
    const overlay = document.querySelector('[data-slot="dialog-overlay"]')!;
    await user.pointer({ target: overlay, keys: "[MouseLeft]" });
  } else await user.click(screen.getByRole("button", { name: path }));
}

async function openExactReport(user: User, props: PageProps, id = "1042") {
  const report = props.data.reports.find(row => row.id === id)!;
  await user.click(
    screen.getByRole("button", { name: `${report.subject} ${report.reason}` })
  );
  return screen.getByRole("dialog", { name: "Report review" });
}

function deferred() {
  let resolve!: () => void;
  let reject!: (cause: Error) => void;
  const promise = new Promise<void>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  window.history.replaceState({}, "", "/reports?record=1042");
  // Reports demo history must not contact any service during these tests.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("Unexpected network")))
  );
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("INT-04 inverse reviewer-draft integration acceptance", () => {
  it("guards the exact ordinary Close reproduction, retains on Keep editing, and only discards explicitly", async () => {
    const user = userEvent.setup();
    const { props, runAction } = renderReport();
    await user.type(
      screen.getByRole("textbox", { name: "Reviewer note" }),
      originalDraft
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    const guard = screen.getByRole("dialog", { name: guardTitle });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(guard.textContent).toContain("Report #1042");
    expect(document.activeElement).toBe(
      within(guard).getByRole("button", { name: "Keep editing" })
    );
    await user.click(
      within(guard).getByRole("button", { name: "Keep editing" })
    );
    expect(noteValue()).toBe(originalDraft);
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await openExactReport(user, props);
    expect(noteValue()).toBe("");
    expect(runAction).not.toHaveBeenCalled();
  });

  it("retains edits made inside the exact final-confirmation Cancel reproduction and submits that same note", async () => {
    const user = userEvent.setup();
    const { runAction } = renderReport();
    await user.type(
      screen.getByRole("textbox", { name: "Reviewer note" }),
      originalDraft
    );
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    const reason = screen.getByRole("textbox", {
      name: "Reason for this action",
    });
    await user.clear(reason);
    await user.type(reason, finalDraft);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(noteValue()).toBe(finalDraft);
    expect(runAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(noteValue("Reason for this action")).toBe(finalDraft);
    await user.click(screen.getByRole("button", { name: "Dismiss report" }));
    expect(runAction).toHaveBeenCalledExactlyOnceWith({
      type: "report.resolve",
      id: "1042",
      value: "dismissed",
      note: finalDraft,
    });
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Report review" })).toBeTruthy()
    );
    // A valid current-target terminal success commits the note baseline.
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Report one-modal supported dismissal paths", () => {
  it.each(["Cancel", "Escape", "outside"] as const)(
    "guards dirty edit %s without losing text",
    async path => {
      const user = userEvent.setup();
      const { runAction } = renderReport();
      await user.type(
        screen.getByRole("textbox", { name: "Reviewer note" }),
        originalDraft
      );
      await dismiss(user, path);
      expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      await user.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(noteValue()).toBe(originalDraft);
      expect(runAction).not.toHaveBeenCalled();
    }
  );

  it.each(["Close", "Escape", "outside"] as const)(
    "cancels final review %s only, retaining the final-stage edits",
    async path => {
      const user = userEvent.setup();
      const { runAction } = renderReport();
      await user.click(screen.getByRole("button", { name: "Resolve" }));
      await user.type(
        screen.getByRole("textbox", { name: "Reason for this action" }),
        finalDraft
      );
      await dismiss(user, path);
      expect(
        screen.getByRole("dialog", { name: "Report review" })
      ).toBeTruthy();
      expect(screen.queryByRole("dialog", { name: guardTitle })).toBeNull();
      expect(noteValue()).toBe(finalDraft);
      await user.keyboard("{Escape}");
      expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
      expect(runAction).not.toHaveBeenCalled();
    }
  );

  it.each(["Close", "Escape", "outside"] as const)(
    "treats discard-stage %s as Keep editing, never as implicit discard",
    async path => {
      const user = userEvent.setup();
      renderReport();
      await user.type(
        screen.getByRole("textbox", { name: "Reviewer note" }),
        originalDraft
      );
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await dismiss(user, path);
      expect(noteValue()).toBe(originalDraft);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    }
  );

  it.each(["Close", "Cancel", "Escape", "outside"] as const)(
    "allows clean %s without a discard prompt",
    async path => {
      const user = userEvent.setup();
      renderReport();
      await dismiss(user, path);
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  );

  it("compares trimmed notes to the captured baseline but guards deletion of a meaningful saved note", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    data.reports.find(row => row.id === "1042")!.note =
      "  Saved synthetic note  ";
    const { props } = renderReport({ data });
    fireEvent.change(screen.getByRole("textbox", { name: "Reviewer note" }), {
      target: { value: "Saved synthetic note\n  " },
    });
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await openExactReport(user, props);
    await user.clear(screen.getByRole("textbox", { name: "Reviewer note" }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Discard draft" }));
    await openExactReport(user, props);
    expect(noteValue()).toBe("  Saved synthetic note  ");
  });

  it("does not reset the baseline or note when the same report snapshot refreshes", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderReport();
    await user.type(
      screen.getByRole("textbox", { name: "Reviewer note" }),
      originalDraft
    );
    rerender(
      <ReportsPage
        {...props}
        data={{
          ...props.data,
          reports: props.data.reports.map(row => ({
            ...row,
            note: "Refreshed synthetic server note",
          })),
        }}
      />
    );
    expect(noteValue()).toBe(originalDraft);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
  });
});

describe("Report draft unconditional ownership boundaries and pending protections", () => {
  it.each(["account", "operator", "role", "mode", "resource"] as const)(
    "clears a dirty discard stage on %s loss and cannot resurrect it on return",
    async boundary => {
      const user = userEvent.setup();
      const { props, rerender, runAction } = renderReport();
      await user.type(
        screen.getByRole("textbox", { name: "Reviewer note" }),
        originalDraft
      );
      await user.click(screen.getByRole("button", { name: "Close" }));
      const data = {
        ...props.data,
        actor: {
          ...props.data.actor,
          ...(boundary === "account" ? { id: "synthetic-other-account" } : {}),
          ...(boundary === "operator"
            ? { operatorId: "synthetic-other-operator" }
            : {}),
          ...(boundary === "role" ? { role: "admin" as const } : {}),
        },
        connection: {
          ...props.data.connection,
          ...(boundary === "mode" ? { mode: "live" as const } : {}),
        },
        reports:
          boundary === "resource"
            ? props.data.reports.filter(row => row.id !== "1042")
            : props.data.reports,
      };
      rerender(<ReportsPage {...props} data={data} />);
      expect(screen.queryByRole("dialog")).toBeNull();
      rerender(<ReportsPage {...props} />);
      expect(screen.queryByRole("dialog")).toBeNull();
      await openExactReport(user, props);
      expect(noteValue()).toBe("");
      expect(runAction).not.toHaveBeenCalled();
    }
  );

  it("does not carry a discarded report's draft to another record or back", async () => {
    const user = userEvent.setup();
    const { props } = renderReport();
    await user.type(
      screen.getByRole("textbox", { name: "Reviewer note" }),
      originalDraft
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard draft" }));
    const other = props.data.reports.find(
      row => row.id !== "1042" && row.status === "open"
    )!;
    await openExactReport(user, props, other.id);
    expect(noteValue()).toBe(other.note || "");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await openExactReport(user, props);
    expect(noteValue()).toBe("");
  });

  it.each(["edit", "discard", "review"] as const)(
    "blocks Escape/outside/explicit controls during parent busy in %s",
    async stage => {
      const user = userEvent.setup();
      const { props, rerender } = renderReport();
      await user.type(
        screen.getByRole("textbox", { name: "Reviewer note" }),
        originalDraft
      );
      if (stage === "discard")
        await user.click(screen.getByRole("button", { name: "Close" }));
      if (stage === "review")
        await user.click(screen.getByRole("button", { name: "Resolve" }));
      rerender(<ReportsPage {...props} busy />);
      const title =
        stage === "edit"
          ? "Report review"
          : stage === "discard"
            ? guardTitle
            : "Resolve report";
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      for (const button of within(
        screen.getByRole("dialog", { name: title })
      ).getAllByRole("button")) {
        expect((button as HTMLButtonElement).disabled).toBe(true);
        await user.click(button);
      }
      await dismiss(user, "Escape");
      await dismiss(user, "outside");
      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
      rerender(<ReportsPage {...props} />);
      if (stage === "discard")
        await user.click(screen.getByRole("button", { name: "Keep editing" }));
      if (stage === "review")
        await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(noteValue()).toBe(originalDraft);
    }
  );

  it("retains final edits after a failed pending decision and blocks duplicate/dismissal while submitting", async () => {
    const user = userEvent.setup();
    const request = deferred();
    const runAction = vi.fn(() => request.promise);
    renderReport({ runAction });
    await user.click(screen.getByRole("button", { name: "Resolve" }));
    await user.type(
      screen.getByRole("textbox", { name: "Reason for this action" }),
      finalDraft
    );
    const submit = screen.getByRole("button", { name: "Resolve report" });
    await user.click(submit);
    await user.click(submit);
    await dismiss(user, "Escape");
    await dismiss(user, "outside");
    expect(screen.getByRole("dialog", { name: "Resolve report" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(runAction).toHaveBeenCalledTimes(1);
    await act(async () => request.reject(new Error("Synthetic refusal")));
    expect(screen.getByRole("alert").textContent).toContain(
      "Synthetic refusal"
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(noteValue()).toBe(finalDraft);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
  });

  it("does not let an old successful completion after account A to B to A commit a new draft baseline or cancel its review", async () => {
    const user = userEvent.setup();
    const request = deferred();
    const runAction = vi.fn(() => request.promise);
    const { props, rerender } = renderReport({ runAction });
    await user.click(screen.getByRole("button", { name: "Resolve" }));
    await user.type(
      screen.getByRole("textbox", { name: "Reason for this action" }),
      originalDraft
    );
    await user.click(screen.getByRole("button", { name: "Resolve report" }));
    rerender(
      <ReportsPage
        {...props}
        data={{
          ...props.data,
          actor: { ...props.data.actor, id: "synthetic-account-B" },
        }}
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<ReportsPage {...props} />);
    await openExactReport(user, props);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await user.type(
      screen.getByRole("textbox", { name: "Reason for this action" }),
      finalDraft
    );
    await act(async () => request.resolve());
    expect(screen.getByRole("dialog", { name: "Dismiss report" })).toBeTruthy();
    expect(noteValue("Reason for this action")).toBe(finalDraft);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
    expect(runAction).toHaveBeenCalledTimes(1);
  });

  it("retains the note when removal succeeds but the terminal report decision fails", async () => {
    const user = userEvent.setup();
    const runAction = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Synthetic terminal refusal"));
    const { props } = renderReport({ runAction });
    const postId = props.data.reports.find(row => row.id === "1042")!.postId;
    await user.click(
      screen.getByRole("button", { name: "Remove and resolve" })
    );
    await user.type(
      screen.getByRole("textbox", { name: "Reason for this action" }),
      finalDraft
    );
    await user.click(
      screen.getByRole("button", { name: "Remove and resolve" })
    );
    await screen.findByText("Synthetic terminal refusal");
    expect(runAction.mock.calls.map(([action]) => action)).toEqual([
      { type: "post.status", id: postId, value: "removed", note: finalDraft },
      {
        type: "report.resolve",
        id: "1042",
        value: "resolved",
        note: finalDraft,
      },
    ]);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(noteValue()).toBe(finalDraft);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
  });

  it("retains the reviewer draft when restore review is cancelled or a post restore succeeds", async () => {
    const user = userEvent.setup();
    const data = createDemo();
    const report = data.reports.find(row => row.id === "1042")!;
    const heldPost = data.posts.find(row => row.status === "removed")!;
    report.postId = heldPost.id;
    const { runAction } = renderReport({ data });
    await user.type(
      screen.getByRole("textbox", { name: "Reviewer note" }),
      originalDraft
    );
    await user.click(screen.getByRole("button", { name: "Restore post" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(noteValue()).toBe(originalDraft);
    await user.click(screen.getByRole("button", { name: "Restore post" }));
    await user.type(
      screen.getByRole("textbox", { name: "Reason for this action" }),
      "Synthetic restore reason"
    );
    await user.click(screen.getByRole("button", { name: "Restore post" }));
    await waitFor(() => expect(noteValue()).toBe(originalDraft));
    expect(runAction).toHaveBeenCalledExactlyOnceWith({
      type: "post.status",
      id: heldPost.id,
      value: "published",
      note: "Synthetic restore reason",
    });
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
  });

  it("retains a reviewer draft when Mark reviewing succeeds because it is not a terminal decision", async () => {
    const user = userEvent.setup();
    renderReport();
    await user.type(
      screen.getByRole("textbox", { name: "Reviewer note" }),
      originalDraft
    );
    await user.click(screen.getByRole("button", { name: "Mark reviewing" }));
    expect(noteValue()).toBe(originalDraft);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: guardTitle })).toBeTruthy();
  });
});
