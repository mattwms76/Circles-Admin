import type { PlatformSettings } from "./admin";

export const SETTINGS_FIELDS = [
  "appName",
  "supportEmail",
  "description",
  "registrationsOpen",
  "circleCreationEnabled",
  "liveStreamingEnabled",
  "maintenanceMode",
  "maxUploadMb",
  "reportThreshold",
] as const satisfies readonly (keyof PlatformSettings)[];

/** Snapshot equality is exact: no string normalization or object key ordering. */
export function settingsEqual(
  a: PlatformSettings,
  b: PlatformSettings
): boolean {
  return SETTINGS_FIELDS.every(key => a[key] === b[key]);
}
