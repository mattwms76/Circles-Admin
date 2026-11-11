import { describe, expect, it } from "vitest";
import type { PlatformSettings } from "@shared/admin";
import { SETTINGS_FIELDS, settingsEqual } from "@shared/settings-concurrency";

const baseline: PlatformSettings = {
  appName: "Circles",
  supportEmail: "support@example.test",
  description: "Configuration",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};

const changed: PlatformSettings = {
  appName: "New Circles",
  supportEmail: "other@example.test",
  description: "New configuration",
  registrationsOpen: false,
  circleCreationEnabled: false,
  liveStreamingEnabled: false,
  maintenanceMode: true,
  maxUploadMb: 19,
  reportThreshold: 4,
};

describe("exact settings snapshot equality", () => {
  it("covers exactly all nine PlatformSettings fields", () => {
    expect(SETTINGS_FIELDS).toHaveLength(9);
    expect([...SETTINGS_FIELDS].sort()).toEqual(Object.keys(baseline).sort());
  });

  it("compares independently of object property insertion order", () => {
    const reordered = Object.fromEntries(
      Object.entries(baseline).reverse()
    ) as unknown as PlatformSettings;
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(baseline));
    expect(settingsEqual(baseline, reordered)).toBe(true);
  });

  it.each(SETTINGS_FIELDS)("detects a changed %s field", key => {
    expect(settingsEqual(baseline, { ...baseline, [key]: changed[key] })).toBe(
      false
    );
  });

  it.each([
    { appName: " Circles " },
    { supportEmail: "SUPPORT@example.test" },
    { supportEmail: " support@example.test " },
    { description: "Configuration " },
  ])("does not trim or lowercase snapshot strings: %j", change => {
    expect(settingsEqual(baseline, { ...baseline, ...change })).toBe(false);
  });

  it("admits identical empty strings in the default snapshot", () => {
    const defaults = { ...baseline, supportEmail: "", description: "" };
    expect(settingsEqual(defaults, { ...defaults })).toBe(true);
  });
});
