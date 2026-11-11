import { isIP } from "node:net";

const MAX_ANCESTORS = 16;
const MAX_CONFIGURATION_LENGTH = 4_096;
const CONFIGURATION_ERROR =
  "Invalid CIRCLES_ADMIN_FRAME_ANCESTORS: expected a comma-separated list of at most 16 distinct canonical HTTPS origins";

function canonicalHttpsOrigin(value: string): boolean {
  // Only printable ASCII is accepted. URL parsing otherwise silently normalizes
  // control characters, Unicode, escaped hosts, case, ports and path syntax.
  if (!/^[\x21-\x7e]+$/.test(value) || /["'*,;\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port === "0" ||
      url.origin !== value
    ) {
      return false;
    }
    const hostname = url.hostname;
    const address = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
    if (isIP(address)) return true;
    return (
      hostname.length <= 253 &&
      hostname
        .split(".")
        .every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    );
  } catch {
    return false;
  }
}

/**
 * Parent origins are separate from frontend/CORS/HSTS configuration. Unset or
 * space-only configuration allows same-origin framing only. Invalid nonempty
 * input fails startup; no rejected origin is included in the error or a header.
 * HTTPS origins use their exact URL.origin serialization, with no trailing slash.
 */
export function parseFrameAncestorOrigins(value: string | undefined): string[] {
  if (value === undefined) return [];
  if (value.length > MAX_CONFIGURATION_LENGTH || /[^\x20-\x7e]/.test(value)) {
    throw new Error(CONFIGURATION_ERROR);
  }
  if (value.trim() === "") return [];
  const origins = value.split(",").map(origin => origin.trim());
  if (
    origins.length > MAX_ANCESTORS ||
    new Set(origins).size !== origins.length ||
    origins.some(origin => !canonicalHttpsOrigin(origin))
  ) {
    throw new Error(CONFIGURATION_ERROR);
  }
  return origins;
}
