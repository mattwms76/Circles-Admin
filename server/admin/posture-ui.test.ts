// Author: Grok
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SystemPostureStrip } from "../../client/src/pages/admin/SystemPostureStrip";
import type { SystemPosture } from "../../shared/posture";

function posture(overrides: Partial<SystemPosture> = {}): SystemPosture {
  return {
    database: { state: "ok", detail: "Probe answered." },
    schemaDrift: { state: "ok", detail: "Contract matches.", href: "/data" },
    sessions: { state: "ok", detail: "2 live sessions." },
    backup: { state: "unknown", detail: "Not wired up." },
    checkedAt: new Date().toISOString(),
    ...overrides,
  };
}

function render(value: SystemPosture | null, loading = false, error = "") {
  vi.stubGlobal("location", new URL("https://admin.example.test/"));
  try {
    return renderToStaticMarkup(
      createElement(SystemPostureStrip, {
        posture: value,
        loading,
        error,
      })
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("system posture strip", () => {
  it("shows all four signals with their state", () => {
    const html = render(posture());
    expect(html).toContain("Control-plane database");
    expect(html).toContain("Source contract");
    expect(html).toContain("Admin sessions");
    expect(html).toContain("Backups");
    expect(html).toContain("posture-ok");
    expect(html).toContain("posture-unknown");
  });

  it("links a signal that has somewhere to go", () => {
    const html = render(posture());
    expect(html).toContain('href="/data"');
  });

  it("does not present an unreadable signal as healthy", () => {
    const html = render(posture());
    // The dot immediately preceding "Backups" must be the unknown state, not a
    // green one: an unreadable signal must never look healthy.
    expect(html).toContain(
      'posture-dot posture-unknown" aria-hidden="true"></span><span><strong>Backups</strong>'
    );
    expect(html).not.toContain(
      'posture-dot posture-ok" aria-hidden="true"></span><span><strong>Backups</strong>'
    );
  });

  it("says why posture is missing rather than rendering nothing", () => {
    expect(render(null, false, "network down")).toContain("network down");
    expect(render(null, true)).toContain("Checking system posture");
  });
});
