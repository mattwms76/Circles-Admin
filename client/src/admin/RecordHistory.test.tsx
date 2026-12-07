// Author: Grok
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RecordHistory } from "./RecordHistory";

describe("RecordHistory", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("never calls the admin API in demo, so a 401 cannot reset the demo", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<RecordHistory targetKind="user" targetId="1" live={false} />);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Record history is kept in the live workspace/)
    ).toBeTruthy();
  });

  it("loads history in the live workspace", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ entries: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchSpy);
    render(<RecordHistory targetKind="user" targetId="1" live />);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain(
      "/api/admin/record-history?kind=user&id=1"
    );
    expect(
      await screen.findByText("No recorded history for this record.")
    ).toBeTruthy();
  });
});
