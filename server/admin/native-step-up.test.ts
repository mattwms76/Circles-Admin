// Author: Grok
import { describe, expect, it, vi } from "vitest";
import {
  awaitNativeStepUp,
  cancelNativeStepUp,
  completeNativeStepUp,
} from "../../client/src/admin/native-step-up";
import { stepUpHeaders } from "../../client/src/admin/step-up";

describe("native re-verification retry", () => {
  it("runs the same request again with the fresh token and settles the caller", async () => {
    const retry = vi.fn(async (token: string) => ({ applied: token }));
    const waiting = awaitNativeStepUp(retry);
    await completeNativeStepUp("fresh-token");
    await expect(waiting).resolves.toEqual({ applied: "fresh-token" });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith("fresh-token");
    // The token is held in memory for the sensitive call only.
    expect(stepUpHeaders()).toEqual({ "x-admin-step-up": "fresh-token" });
  });

  it("sends nothing when the dialog is cancelled", async () => {
    const retry = vi.fn(async () => ({}));
    const waiting = awaitNativeStepUp(retry);
    cancelNativeStepUp();
    await expect(waiting).rejects.toThrow(/cancelled. Nothing was changed/);
    expect(retry).not.toHaveBeenCalled();
  });

  it("supersedes an older waiting request instead of stacking retries", async () => {
    const older = vi.fn(async () => ({}));
    const newer = vi.fn(async () => ({ ok: true }));
    const first = awaitNativeStepUp(older);
    const second = awaitNativeStepUp(newer);
    await expect(first).rejects.toThrow(/replaced by a newer request/);
    await completeNativeStepUp("token");
    await expect(second).resolves.toEqual({ ok: true });
    expect(older).not.toHaveBeenCalled();
  });

  it("reports a refused retry to the caller and clears the waiter", async () => {
    const waiting = awaitNativeStepUp(async () => {
      throw new Error(
        "Fresh verification was not accepted for this administrative action"
      );
    });
    await completeNativeStepUp("stale");
    await expect(waiting).rejects.toThrow(/not accepted/);
    // Nothing is left waiting, so a later completion is a no-op.
    await expect(completeNativeStepUp("again")).resolves.toBeUndefined();
  });
});
