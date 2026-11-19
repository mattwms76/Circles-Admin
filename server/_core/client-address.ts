import { isIP } from "node:net";
import type { Request } from "express";

const MAX_TRUSTED_HOPS = 5;

type Environment = NodeJS.ProcessEnv;

/**
 * CIRCLES_ADMIN_TRUSTED_PROXY: unset/"false" = no proxy is trusted; "true" = one
 * trusted reverse proxy; an integer 1-5 = that many trusted proxy hops.
 */
export function trustedProxyHops(env: Environment = process.env): number {
  const raw = env.CIRCLES_ADMIN_TRUSTED_PROXY?.trim().toLowerCase();
  if (!raw || raw === "false" || raw === "0") return 0;
  if (raw === "true") return 1;
  if (!/^[1-9]$/.test(raw)) return 0;
  const hops = Number(raw);
  return hops <= MAX_TRUSTED_HOPS ? hops : 0;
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
