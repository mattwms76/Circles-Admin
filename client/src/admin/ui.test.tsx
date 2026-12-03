import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ThemeToggle, ADMIN_THEME_STORAGE_KEY } from "./ThemeToggle";
import {
  Avatar,
  Badge,
  ConfirmDialog,
  EmptyState,
  ExportCsvButton,
} from "./ui";

describe("Badge", () => {
  it("defaults to the neutral tone and honours an explicit tone", () => {
    const { container, rerender } = render(<Badge>Pending</Badge>);
    expect(container.querySelector(".badge-neutral")).not.toBeNull();

    rerender(<Badge tone="amber">Review</Badge>);
    expect(container.querySelector(".badge-amber")).not.toBeNull();
    expect(container.querySelector(".badge-neutral")).toBeNull();
  });
});

describe("Avatar", () => {
  it("shows the initials of a two-part name when there is no image", () => {
    render(<Avatar name="Ava Mitchell" />);
    expect(screen.getByLabelText("Ava Mitchell avatar").textContent).toBe("AM");
  });

  it("uses at most two initials for a longer name", () => {
    render(<Avatar name="Maya Ling Chen" />);
    expect(screen.getByLabelText("Maya Ling Chen avatar").textContent).toBe(
      "ML"
    );
  });

  it("falls back to initials when the image fails to load", async () => {
    const { container } = render(
      <Avatar name="Noah Carter" src="/community/portrait-noah.jpeg" />
    );
    const image = container.querySelector("img");
    expect(image).not.toBeNull();

    // A broken image must not leave an empty avatar behind.
    image!.dispatchEvent(new Event("error"));

    await waitFor(() => expect(container.querySelector("img")).toBeNull());
    expect(screen.getByLabelText("Noah Carter avatar").textContent).toBe("NC");
  });

  it("retries the image when the source changes", async () => {
    const { container, rerender } = render(
      <Avatar name="Ava Mitchell" src="/one.jpg" />
    );
    container.querySelector("img")!.dispatchEvent(new Event("error"));
    await waitFor(() => expect(container.querySelector("img")).toBeNull());

    rerender(<Avatar name="Ava Mitchell" src="/two.jpg" />);
    await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
    expect(container.querySelector("img")!.getAttribute("src")).toBe(
      "/two.jpg"
    );
  });
});

describe("EmptyState", () => {
  it("announces the title and description as a status region with its action", () => {
    render(
      <EmptyState
        title="No circles"
        description="Nothing matches this filter"
        action={<button type="button">Reset</button>}
      />
    );
    const region = screen.getByRole("status");
    expect(region.textContent).toContain("No circles");
    expect(region.textContent).toContain("Nothing matches this filter");
    expect(screen.getByRole("button", { name: "Reset" })).not.toBeNull();
  });
});

describe("ExportCsvButton", () => {
  it("is disabled until there is at least one row", () => {
    const { rerender } = render(
      <ExportCsvButton filename="users.csv" rows={[]} />
    );
    expect(
      screen
        .getByRole("button", { name: /export csv/i })
        .hasAttribute("disabled")
    ).toBe(true);

    rerender(<ExportCsvButton filename="users.csv" rows={[{ id: 1 }]} />);
    expect(
      screen
        .getByRole("button", { name: /export csv/i })
        .hasAttribute("disabled")
    ).toBe(false);
  });

  it("stays disabled when the page marks it so, even with rows", () => {
    render(
      <ExportCsvButton filename="users.csv" rows={[{ id: 1 }]} disabled />
    );
    expect(
      screen
        .getByRole("button", { name: /export csv/i })
        .hasAttribute("disabled")
    ).toBe(true);
  });
});

describe("ConfirmDialog", () => {
  function setup(props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onOpenChange = vi.fn();
    const view = render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Pause circle"
        description="The circle stops accepting new posts."
        confirmLabel="Pause circle"
        onConfirm={onConfirm}
        {...props}
      />
    );
    return { onConfirm, onOpenChange, ...view };
  }

  it("renders the reason field and both actions when open", () => {
    setup();
    expect(screen.getByLabelText("Reason for this action")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).not.toBeNull();
    expect(screen.getByText("Pause circle", { selector: "h2" })).not.toBeNull();
  });

  it("rejects a reason shorter than five characters without calling the action", async () => {
    const user = userEvent.setup();
    const { onConfirm } = setup();

    await user.type(screen.getByLabelText("Reason for this action"), "no");
    await user.click(screen.getByRole("button", { name: "Pause circle" }));

    expect(screen.getByRole("alert").textContent).toBe(
      "Enter a reason between 5 and 500 characters."
    );
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("passes the trimmed reason and closes on success", async () => {
    const user = userEvent.setup();
    const { onConfirm, onOpenChange } = setup();

    await user.type(
      screen.getByLabelText("Reason for this action"),
      "  duplicate community  "
    );
    await user.click(screen.getByRole("button", { name: "Pause circle" }));

    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith("duplicate community")
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("surfaces the action's error and keeps the dialog open", async () => {
    const user = userEvent.setup();
    const onConfirm = vi
      .fn()
      .mockRejectedValue(new Error("Circle already paused"));
    const onOpenChange = vi.fn();

    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Pause circle"
        description="The circle stops accepting new posts."
        confirmLabel="Pause circle"
        onConfirm={onConfirm}
      />
    );

    await user.type(
      screen.getByLabelText("Reason for this action"),
      "operator request"
    );
    await user.click(screen.getByRole("button", { name: "Pause circle" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Circle already paused"
      )
    );
    // A failed action must not report success by closing the dialog.
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("seeds the reason from initialReason when reopened", async () => {
    const user = userEvent.setup();
    const props = {
      onOpenChange: vi.fn(),
      title: "Pause circle",
      description: "The circle stops accepting new posts.",
      confirmLabel: "Pause circle",
      onConfirm: vi.fn().mockResolvedValue(undefined),
      initialReason: "reported by moderator",
    };
    const { rerender } = render(<ConfirmDialog open {...props} />);
    expect(
      (screen.getByLabelText("Reason for this action") as HTMLTextAreaElement)
        .value
    ).toBe("reported by moderator");

    await user.clear(screen.getByLabelText("Reason for this action"));
    rerender(<ConfirmDialog open={false} {...props} />);
    rerender(<ConfirmDialog open {...props} />);

    await waitFor(() =>
      expect(
        (screen.getByLabelText("Reason for this action") as HTMLTextAreaElement)
          .value
      ).toBe("reported by moderator")
    );
  });
});

describe("ThemeToggle and progressive disclosure design additions", () => {
  it("toggles document.documentElement.dark and persists the theme choice", async () => {
    const user = userEvent.setup();
    window.localStorage.removeItem(ADMIN_THEME_STORAGE_KEY);
    document.documentElement.classList.remove("dark");
    render(<ThemeToggle />);
    const btn = screen.getByRole("button", { name: /Switch to dark theme/i });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    await user.click(btn);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)).toBe("dark");
  });
});
