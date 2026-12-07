// Author: Grok
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminOperator } from "@shared/admin";
import { createDemo } from "@/admin/demo";
import { TeamPage } from "./TeamPage";
import { teamActionUnavailable } from "./team-action-availability";

function fixture() {
  const data = createDemo();
  data.actor = {
    id: "actor",
    operatorId: "self",
    openId: "synthetic-self",
    name: "Synthetic actor",
    role: "owner",
  };
  data.team = [
    {
      id: "owner",
      name: "Protected owner",
      role: "owner",
      status: "active",
      openId: "synthetic-owner",
    },
    {
      id: "self",
      name: "Current operator",
      role: "admin",
      status: "active",
      openId: "synthetic-self",
    },
    {
      id: "other",
      name: "Other operator",
      role: "moderator",
      status: "active",
      openId: "synthetic-other",
    },
    {
      id: "revoked",
      name: "Revoked operator",
      role: "analyst",
      status: "revoked",
      openId: "synthetic-revoked",
    },
  ].map(
    value =>
      ({
        ...value,
        email: `${value.id}@example.invalid`,
        lastActiveAt: "2026-12-01T00:00:00Z",
      }) as AdminOperator
  );
  return data;
}
function setup(overrides: Partial<Parameters<typeof TeamPage>[0]> = {}) {
  const data = fixture();
  const runAction = vi.fn().mockResolvedValue(undefined);
  const props = {
    data,
    search: "",
    can: () => true,
    runAction,
    busy: false,
    error: "",
    refresh: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { ...render(<TeamPage {...props} />), props, runAction };
}
function row(name: string) {
  return within(screen.getByText(name, { selector: "strong" }).closest("tr")!);
}

describe("Team action availability", () => {
  beforeEach(() => window.history.replaceState({}, "", "/team"));
  it("shows owner, self and revoked reasons visibly and associates them with disabled row controls", () => {
    setup();
    for (const name of ["Protected owner", "Current operator"]) {
      const target = row(name);
      for (const action of ["Edit", "Revoke"]) {
        const button = target.getByRole("button", { name: action });
        expect(button.hasAttribute("disabled")).toBe(true);
        const reason = document.getElementById(
          button.getAttribute("aria-describedby")!
        );
        expect(reason?.textContent).toContain(
          name === "Protected owner"
            ? "owner accounts are protected"
            : "your own operator account is protected"
        );
      }
    }
    const revoked = row("Revoked operator");
    expect(
      revoked.getByText("Revoke unavailable: access is already revoked.")
    ).not.toBeNull();
    expect(
      revoked.getByRole("button", { name: "Edit" }).hasAttribute("disabled")
    ).toBe(false);
  });

  it.each(["role", "pending", "unready"])(
    "distinguishes %s action unavailability with visible text",
    state => {
      const data = fixture();
      if (state === "unready") data.connection.writesReady = false;
      setup({ data, busy: state === "pending", can: () => state !== "role" });
      const reason = row("Other operator").getByText(
        state === "role"
          ? "Edit unavailable: your current role does not permit this action."
          : state === "pending"
            ? "Edit unavailable: another action is pending. Wait for it to finish."
            : "Edit unavailable: the connection is not ready for writes."
      );
      expect(reason).not.toBeNull();
      expect(
        row("Other operator")
          .getByRole("button", { name: "Edit" })
          .hasAttribute("disabled")
      ).toBe(true);
      expect(
        screen
          .getByRole("button", { name: "Provision operator" })
          .hasAttribute("disabled")
      ).toBe(true);
    }
  );

  it("protects the validated operator ID even when no OpenID is displayed", () => {
    const data = fixture();
    data.actor = { ...data.actor, openId: undefined };
    expect(
      teamActionUnavailable({
        action: "edit",
        operator: data.team[1],
        actor: data.actor,
        connection: data.connection,
        busy: false,
        allowed: true,
      })
    ).toContain("own operator account");
  });

  it("final revoke review names the exact operator and does not change mobile or circle authority", async () => {
    const user = userEvent.setup();
    const { runAction } = setup();
    await user.click(
      row("Other operator").getByRole("button", { name: "Revoke" })
    );
    const summary = screen.getByRole("region", { name: "Final action review" });
    expect(summary.textContent).toContain("Operator IDother");
    expect(summary.textContent).toContain(
      "Other operator · other@example.invalid · synthetic-other"
    );
    expect(summary.textContent).toContain("Before: active");
    expect(summary.textContent).toContain("After: revoked");
    await user.type(
      screen.getByLabelText("Reason for this action"),
      "  Synthetic access removal  "
    );
    await user.click(screen.getByRole("button", { name: "Revoke access" }));
    expect(runAction).toHaveBeenCalledWith({
      type: "operator.revoke",
      id: "other",
      note: "Synthetic access removal",
    });
  });
});

describe("Team operator draft dismissal", () => {
  beforeEach(() => window.history.replaceState({}, "", "/team"));
  it.each(["Cancel", "Close", "Escape", "overlay"])(
    "guards %s, keeps draft on retain and uses one modal",
    async path => {
      const user = userEvent.setup();
      const { runAction } = setup();
      await user.click(
        row("Other operator").getByRole("button", { name: "Edit" })
      );
      fireEvent.change(screen.getByLabelText("Name"), {
        target: { value: "Edited operator" },
      });
      if (path === "Escape") await user.keyboard("{Escape}");
      else if (path === "overlay")
        await user.click(
          document.querySelector('[data-slot="dialog-overlay"]')!
        );
      else await user.click(screen.getByRole("button", { name: path }));
      expect(
        screen.getByRole("heading", { name: "Discard unsaved operator?" })
      ).not.toBeNull();
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      await user.click(screen.getByRole("button", { name: "Keep editing" }));
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
        "Edited operator"
      );
      expect(document.activeElement).toBe(screen.getByLabelText("Name"));
      expect(runAction).not.toHaveBeenCalled();
    }
  );

  it("discards without writing and reopening restores source values", async () => {
    const user = userEvent.setup();
    const { runAction } = setup();
    await user.click(
      row("Other operator").getByRole("button", { name: "Edit" })
    );
    await user.type(screen.getByLabelText("Audit note"), "Unsaved note");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(
      row("Other operator").getByRole("button", { name: "Edit" })
    );
    expect(
      (screen.getByLabelText("Audit note") as HTMLTextAreaElement).value
    ).toBe("");
    expect(runAction).not.toHaveBeenCalled();
  });

  it.each(["account", "authority"])(
    "does not guard immediate clearing after %s loss",
    async change => {
      const user = userEvent.setup();
      const { props, rerender } = setup();
      await user.click(
        row("Other operator").getByRole("button", { name: "Edit" })
      );
      await user.type(screen.getByLabelText("Audit note"), "Private draft");
      if (change === "account")
        rerender(
          <TeamPage
            {...props}
            data={{
              ...props.data,
              actor: { ...props.data.actor, id: "next", operatorId: "next" },
            }}
          />
        );
      else rerender(<TeamPage {...props} can={() => false} />);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.queryByRole("heading", { name: "Discard unsaved operator?" })
      ).toBeNull();
      rerender(<TeamPage {...props} />);
      await user.click(
        row("Other operator").getByRole("button", { name: "Edit" })
      );
      expect(
        (screen.getByLabelText("Audit note") as HTMLTextAreaElement).value
      ).toBe("");
    }
  );
});

describe("Team stale completion", () => {
  it("does not close or reset another account's newer editor after an old save resolves", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    const runAction = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    const { props, rerender } = setup({ runAction });
    await user.click(
      row("Other operator").getByRole("button", { name: "Edit" })
    );
    await user.type(screen.getByLabelText("Audit note"), "Old-account reason");
    await user.click(screen.getByRole("button", { name: "Save operator" }));
    const nextData = {
      ...props.data,
      actor: { ...props.data.actor, id: "next", operatorId: "next" },
    };
    rerender(<TeamPage {...props} data={nextData} />);
    await user.click(
      row("Other operator").getByRole("button", { name: "Edit" })
    );
    await user.type(screen.getByLabelText("Audit note"), "New-account draft");
    await act(async () => finish());
    expect(
      (screen.getByLabelText("Audit note") as HTMLTextAreaElement).value
    ).toBe("New-account draft");
  });
});
