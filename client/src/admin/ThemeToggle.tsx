// Author: Grok
import * as React from "react";
import { Moon, Sun } from "lucide-react";

export const THEME_TOGGLE_EVENT_NAME = "circles-admin:toggle-theme";
export const ADMIN_THEME_STORAGE_KEY = "circles-admin-theme-v1";

function readInitialDark(): boolean {
  try {
    if (
      typeof window !== "undefined" &&
      typeof window.localStorage?.getItem === "function"
    ) {
      return window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY) === "dark";
    }
  } catch {
    // Ignore storage read errors.
  }
  return false;
}

export function ThemeToggle() {
  const [dark, setDark] = React.useState<boolean>(readInitialDark);

  React.useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", dark);
    }
    try {
      if (
        typeof window !== "undefined" &&
        typeof window.localStorage?.setItem === "function"
      ) {
        window.localStorage.setItem(
          ADMIN_THEME_STORAGE_KEY,
          dark ? "dark" : "light"
        );
      }
    } catch {
      // Ignore storage quota errors.
    }
  }, [dark]);

  React.useEffect(() => {
    const toggle = () => setDark(current => !current);
    window.addEventListener(THEME_TOGGLE_EVENT_NAME, toggle);
    return () => window.removeEventListener(THEME_TOGGLE_EVENT_NAME, toggle);
  }, []);

  return (
    <button
      type="button"
      className="icon-button"
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      aria-pressed={dark}
      onClick={() => setDark(current => !current)}
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}
