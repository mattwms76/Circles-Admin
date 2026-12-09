import { describe, expect, it, vi } from "vitest";
import {
  deleteLiveKitRoomIfConfigured,
  removeLiveKitCohostIfConfigured,
} from "./livekit-room";

describe("admin LiveKit disconnect", () => {
  it("does nothing when LiveKit is not configured", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await deleteLiveKitRoomIfConfigured(4, {});
    await removeLiveKitCohostIfConfigured(4, 9, {});
    await deleteLiveKitRoomIfConfigured(4, {
      LIVEKIT_URL: "https://example.test",
      LIVEKIT_API_KEY: "key",
      LIVEKIT_API_SECRET: "secret",
    });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
