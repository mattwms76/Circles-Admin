// Author: Grok
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ADMIN_THEME_STORAGE_KEY, ThemeToggle } from "@/admin/ThemeToggle";

afterEach(() => {
  window.localStorage.removeItem(ADMIN_THEME_STORAGE_KEY);
  document.documentElement.classList.remove("dark");
});

describe("preserved theme state", () => {
  it("restores the saved dark state on mount and the new light state on remount", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(ADMIN_THEME_STORAGE_KEY, "dark");
    const first = render(<ThemeToggle />);
    const toggle = screen.getByRole("button", {
      name: "Switch to light theme",
    });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    first.unmount();
    render(<ThemeToggle />);
    expect(
      screen
        .getByRole("button", { name: "Switch to dark theme" })
        .getAttribute("aria-pressed")
    ).toBe("false");
  });

  it("defaults to light for an unsupported stored preference without changing the key", () => {
    window.localStorage.setItem(ADMIN_THEME_STORAGE_KEY, "unsupported");
    render(<ThemeToggle />);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)).toBe("light");
  });
});
