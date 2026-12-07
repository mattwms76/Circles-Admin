// Author: Grok
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Avatar } from "@/admin/ui";
import { TableSelector } from "@/pages/admin/data-workspace/table-selector";
import { TABLES } from "@/pages/admin/data-workspace/model";
import { TABLE_POLICIES } from "@shared/parity-policy";
import type { SourceParityStatus } from "@shared/parity";

const schema: SourceParityStatus = {
  schema: "circles_app",
  projectRef: "synthetic",
  checkedAt: null,
  capturedAt: "2026-12-05",
  source: "captured",
  ready: false,
  sourceWritesReady: false,
  issues: [],
  policies: TABLE_POLICIES,
  tableCount: TABLES.length,
};
describe("UI semantic structures", () => {
  it("groups selectable source-table buttons without a malformed ARIA list and retains Enter/Space focus and pressed state", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const view = render(
      <TableSelector
        schema={schema}
        selectedTable="users"
        onSelect={onSelect}
        hidden={false}
      />
    );
    const group = screen.getByRole("group", { name: "Captured source tables" });
    expect(within(group).queryByRole("list")).toBeNull();
    expect(within(group).getAllByRole("button")).toHaveLength(TABLES.length);
    const target = within(group).getByRole("button", { name: /^circles / });
    target.focus();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith("circles");
    expect(document.activeElement).toBe(target);
    await user.keyboard(" ");
    expect(onSelect).toHaveBeenCalledTimes(2);
    view.rerender(
      <TableSelector
        schema={schema}
        selectedTable="circles"
        onSelect={onSelect}
        hidden={false}
      />
    );
    expect(target.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(target);
  });

  it("does not expose redundant avatar text or prohibited naming attributes, while adjacent identity remains in the button name", async () => {
    const user = userEvent.setup();
    const clicked = vi.fn();
    const { container } = render(
      <button onClick={clicked}>
        <Avatar name="Ava Mitchell" src="/synthetic-avatar.jpg" />
        <span>Ava Mitchell</span>
      </button>
    );
    const button = screen.getByRole("button", { name: "Ava Mitchell" });
    const avatar = container.querySelector(".avatar")!;
    expect(avatar.getAttribute("aria-hidden")).toBe("true");
    expect(avatar.hasAttribute("aria-label")).toBe(false);
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent.error(avatar.querySelector("img")!);
    expect(avatar.textContent).toBe("AM");
    expect(screen.getByRole("button", { name: "Ava Mitchell" })).toBe(button);
    button.focus();
    await user.keyboard("{Enter}");
    expect(clicked).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button);
  });
});
