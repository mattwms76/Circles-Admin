import { isIP } from "node:net";
import type { Request } from "express";
import { StartupConfigurationError } from "./startup-error";

const MAX_TRUSTED_HOPS = 5;

type Environment = NodeJS.ProcessEnv;

/**
 * CIRCLES_ADMIN_TRUSTED_PROXY: unset/"false"/"0" = no proxy is trusted; "true" =
 * one trusted reverse proxy; an integer 1-5 = that many trusted proxy hops.
 * Anything else (for example 6-9, "yes", "2.5") is a configuration mistake and
 * throws, so a typo can never silently disable proxy handling and put every
 * visitor behind the proxy's single shared sign-in budget.
 */
export function parseTrustedProxyHops(env: Environment = process.env): number {
  const raw = env.CIRCLES_ADMIN_TRUSTED_PROXY?.trim().toLowerCase();
  if (!raw || raw === "false" || raw === "0") return 0;
  if (raw === "true") return 1;
  const hops = /^[1-9]$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(hops) || hops > MAX_TRUSTED_HOPS) {
    throw new StartupConfigurationError(
      `CIRCLES_ADMIN_TRUSTED_PROXY must be unset, "false", "true", or an integer from 1 to ${MAX_TRUSTED_HOPS}`
    );
  }
  return hops;
}

/** Startup check: refuses to boot on an invalid CIRCLES_ADMIN_TRUSTED_PROXY. */
export function assertTrustedProxyConfiguration(
  env: Environment = process.env
): void {
  parseTrustedProxyHops(env);
}

/**
 * Request-time reader. The value is validated at startup; if it is somehow
 * invalid here, trust nothing (the safe direction: X-Forwarded-For ignored).
 */
export function trustedProxyHops(env: Environment = process.env): number {
  try {
    return parseTrustedProxyHops(env);
  } catch {
    return 0;
  }
}

function normalize(address: string): string {
  return address.startsWith("::ffff:") ? address.slice(7) : address;
}

/**
 * Returns the address used to key admission budgets.
 *
 * Without a trusted proxy this is the accepted socket address and
 * X-Forwarded-For is ignored. With N trusted proxy hops the client is the
 * Nth entry counted from the RIGHT of X-Forwarded-For: every entry to its left
 * is client-controlled and spoofable, every proxy we operate appends to the
 * right. An absent, short, or malformed header falls back to the socket.
 */
export function clientAddress(
  req: Pick<Request, "socket" | "get">,
  env: Environment = process.env
): string {
  const socket = req.socket?.remoteAddress;
  const remote = socket && socket.length <= 128 ? normalize(socket) : "unknown";
  const hops = trustedProxyHops(env);
  if (hops === 0) return remote;
  const header = req.get("x-forwarded-for");
  if (!header) return remote;
  const hopsList = header.split(",").map(part => part.trim());
  if (hopsList.length < hops) return remote;
  const candidate = hopsList[hopsList.length - hops] ?? "";
  return isIP(candidate) ? normalize(candidate) : remote;
}
