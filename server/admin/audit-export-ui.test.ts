// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AuditExportPanel from "../../client/src/admin/AuditExportPanel";
import { createDemo } from "../../client/src/admin/demo";

let capturedCsv = "";

function captureDownloads() {
  class CapturedBlob {
    constructor(parts: unknown[]) {
      capturedCsv = parts.map(part => String(part)).join("");
    }
  }
  vi.stubGlobal("Blob", CapturedBlob);
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:synthetic-audit-export"),
    revokeObjectURL: vi.fn(),
  });
  return vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => undefined);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  capturedCsv = "";
});

describe("AuditExportPanel", () => {
  it("labels demo export as sampled only and uses the established formula-safe CSV helper", async () => {
    const click = captureDownloads();
    const data = createDemo();
    data.audit[0] = { ...data.audit[0], note: "=SUM(A1:A2)" };
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const user = userEvent.setup();

    render(React.createElement(AuditExportPanel, { data }));
    expect(
      screen.getByText(
        /Demo sample only: this downloads matching synthetic records/i
      )
    ).toBeTruthy();
    expect(screen.getByText(/not a live audit-history export/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Export audit CSV" }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(capturedCsv).toContain("'=SUM(A1:A2)");
    expect(screen.getByText(/Sampled \d+ records?\./)).toBeTruthy();
    expect(screen.getByText(/100-row cap;/)).toBeTruthy();
  });

  it("posts a live export with cookie-compatible JSON/CSRF headers and reports the explicit cap result", async () => {
    const click = captureDownloads();
    const data = createDemo();
    data.connection = {
      mode: "live",
      ready: true,
      writesReady: false,
      message: "Synthetic live test only",
    };
    data.audit = [{ ...data.audit[0], note: "stale-private-snapshot-note" }];
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        entries: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            actor: "Synthetic operator",
            actorRole: "admin",
            action: "report.resolve",
            target: "report",
            targetId: "7",
            note: "Synthetic review record",
            createdAt: "2026-10-26T09:00:00.000Z",
            locator: "synthetic-private-storage-locator",
            providerToken: "synthetic-private-provider-token",
            sessionFingerprint: "synthetic-private-session-fingerprint",
          },
        ],
        nextCursor: null,
        cap: 100,
        truncated: false,
        asOf: "2026-10-26T10:00:00.000Z",
      }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    const user = userEvent.setup();

    render(React.createElement(AuditExportPanel, { data }));
    await user.type(
      screen.getByLabelText("Exact action (optional)"),
      "report.resolve"
    );
    await user.click(screen.getByRole("button", { name: "Export audit CSV" }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
    expect(click).toHaveBeenCalledOnce();
    expect(capturedCsv).toContain("Synthetic review record");
    expect(capturedCsv).not.toContain("stale-private-snapshot-note");
    expect(capturedCsv).not.toContain("synthetic-private-");
    expect(capturedCsv.split("\r\n")[0]).toBe(
      '\uFEFF"timestamp","actor","role","action","target","targetId","note"'
    );
    const [path, options] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/admin/audit/export");
    expect(options.method).toBe("POST");
    expect(options.credentials).toBe("include");
    expect(options.headers).toMatchObject({
      "Content-Type": "application/json",
      "x-circles-admin": "1",
    });
    const body = JSON.parse(String(options.body));
    expect(body).toMatchObject({ cap: 100, action: "report.resolve" });
    expect(body.start).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
    expect(body.end).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
    const resultStatus = screen.getAllByRole("status").at(-1);
    expect(resultStatus?.textContent).toMatch(/Exported 1 record\./);
    expect(resultStatus?.textContent).toMatch(
      /100-row cap;\s*no additional matching records/i
    );
  });

  it("does not let a live moderator invoke the raw audit export endpoint", () => {
    const click = captureDownloads();
    const data = createDemo();
    data.connection.mode = "live";
    data.actor.role = "moderator";
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    render(React.createElement(AuditExportPanel, { data }));
    expect(
      screen.getByText(
        /Audit exports are available only to owner and admin roles/i
      )
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Export audit CSV" })
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(capturedCsv).toBe("");
  });

  it.each(["analyst", "moderator"] as const)(
    "does not download demo audit records for a %s",
    role => {
      const click = captureDownloads();
      const data = createDemo();
      data.actor.role = role;
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      render(React.createElement(AuditExportPanel, { data }));
      expect(
        screen.queryByRole("button", { name: "Export audit CSV" })
      ).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(capturedCsv).toBe("");
    }
  );

  it.each([401, 403])(
    "does not download accumulated private records when a later chunk returns %s",
    async status => {
      const click = captureDownloads();
      const data = createDemo();
      data.connection.mode = "live";
      const fetchSpy = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            entries: [
              { ...data.audit[0], note: "partial-private-export-note" },
            ],
            nextCursor: "synthetic-next-chunk",
            cap: 250,
            truncated: false,
            asOf: "2026-10-26T10:00:00.000Z",
          }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status,
          json: async () => ({
            error: "Synthetic export authorization denied.",
          }),
        });
      vi.stubGlobal("fetch", fetchSpy);
      const user = userEvent.setup();
      render(React.createElement(AuditExportPanel, { data }));
      await user.selectOptions(screen.getByLabelText("Export row cap"), "250");
      await user.click(
        screen.getByRole("button", { name: "Export audit CSV" })
      );
      expect((await screen.findByRole("alert")).textContent).toBe(
        "Synthetic export authorization denied."
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const [, options] = fetchSpy.mock.calls[1] as [string, RequestInit];
      expect(JSON.parse(String(options.body))).toMatchObject({
        cap: 250,
        cursor: "synthetic-next-chunk",
      });
      expect(click).not.toHaveBeenCalled();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      expect(capturedCsv).toBe("");
      expect(screen.queryByText("partial-private-export-note")).toBeNull();
      expect(screen.queryByText(/Exported \d+ records?/)).toBeNull();
    }
  );
});
