// Author: Grok
import { isIP } from "node:net";
import type { NextFunction, Request, RequestHandler, Response } from "express";

export const AUTH_ADMISSION_DEFAULTS = {
  maxConcurrent: 8,
  maxRequestsPerPeer: 10,
  maxRequestsPerClient: 30,
  maxRequestsPerTrustedProxy: 300,
  maxRequestsPerWindow: 600,
  peerWindowMs: 60_000,
  maxTrackedPeers: 1_024,
  maxTrackedClients: 1_024,
} as const;

export type ProxyAdmissionPolicy = {
  trustedProxyIPs: readonly string[];
  forwardedHops: number;
};

type IdentityRequest = Pick<Request, "socket" | "get">;
export type AdmissionIdentity = {
  peer: string;
  client: string;
  trustedProxy: boolean;
  allowed: boolean;
};

/** Literal IPs only: no hostnames, ports, zones, CIDRs or permissive IP regex. */
export function canonicalIPAddress(
  value: string | undefined
): string | undefined {
  if (!value || value.length > 64 || value.includes("%") || !isIP(value))
    return undefined;
  if (isIP(value) === 4) return value;
  const normalized = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  // URL canonicalizes mapped IPv4 to hexadecimal; unify it with IPv4 sockets.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (mapped) {
    const high = Number.parseInt(mapped[1]!, 16);
    const low = Number.parseInt(mapped[2]!, 16);
    return `${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`;
  }
  return normalized;
}

/** Both settings are required. The old TRUSTED_PROXY=true flag grants nothing. */
export function readProxyAdmissionPolicy(
  env: NodeJS.ProcessEnv = process.env
): ProxyAdmissionPolicy {
  const ips = env.CIRCLES_ADMIN_TRUSTED_PROXY_IPS?.trim();
  const hops = env.CIRCLES_ADMIN_TRUSTED_PROXY_HOPS?.trim();
  if (!ips && !hops) return { trustedProxyIPs: [], forwardedHops: 0 };
  if (!ips || !hops || !/^[1-8]$/.test(hops))
    throw new Error(
      "Explicit proxy IPs and a reviewed hop count (1-8) are required"
    );
  const addresses = ips
    .split(",")
    .map(value => canonicalIPAddress(value.trim()));
  if (addresses.length > 32 || addresses.some(value => !value))
    throw new Error(
      "Trusted proxy configuration requires at most 32 literal IPs"
    );
  return {
    trustedProxyIPs: [...new Set(addresses as string[])],
    forwardedHops: Number(hops),
  };
}

function validateProxyPolicy(
  policy: ProxyAdmissionPolicy
): ProxyAdmissionPolicy {
  if (policy.trustedProxyIPs.length === 0 && policy.forwardedHops === 0)
    return { trustedProxyIPs: [], forwardedHops: 0 };
  return readProxyAdmissionPolicy({
    CIRCLES_ADMIN_TRUSTED_PROXY_IPS: policy.trustedProxyIPs.join(","),
    CIRCLES_ADMIN_TRUSTED_PROXY_HOPS: String(policy.forwardedHops),
  });
}

/**
 * An enabled policy requires a trusted socket and an exact-length overwritten
 * chain: client, then explicitly trusted intermediate hops. Direct origin or
 * malformed chains fail closed, never falling back to header-derived identity.
 */
export function resolveAdmissionIdentity(
  req: IdentityRequest,
  policy: ProxyAdmissionPolicy
): AdmissionIdentity {
  const peer = canonicalIPAddress(req.socket?.remoteAddress) ?? "unknown";
  const direct = { peer, client: peer, trustedProxy: false, allowed: true };
  if (!policy.trustedProxyIPs.length) return direct;
  if (!policy.trustedProxyIPs.includes(peer))
    return { ...direct, allowed: false };
  const header = req.get("x-forwarded-for");
  if (!header || header.length > 512) return { ...direct, allowed: false };
  const entries = header
    .split(",")
    .map(value => canonicalIPAddress(value.trim()));
  if (
    entries.length !== policy.forwardedHops ||
    entries.some(value => !value) ||
    entries.slice(1).some(value => !policy.trustedProxyIPs.includes(value!))
  )
    return { ...direct, allowed: false };
  return { peer, client: entries[0]!, trustedProxy: true, allowed: true };
}

const admittedIdentities = new WeakMap<IdentityRequest, AdmissionIdentity>();

/** Reuse the outer gate's decision, including injected test/config policy. */
export function admissionClientAddress(
  req: IdentityRequest,
  env: NodeJS.ProcessEnv = process.env
): string {
  const identity =
    admittedIdentities.get(req) ??
    resolveAdmissionIdentity(req, readProxyAdmissionPolicy(env));
  // No fallback to a claimed identity on a rejected/invalid proxy request.
  return identity.allowed ? identity.client : identity.peer;
}

type PeerWindow = { requests: number; expiresAt: number };
type AuthAdmissionLease = {
  activeWork: number;
  released: boolean;
  release: () => void;
};
const admissionLeases = new WeakMap<Response, AuthAdmissionLease>();

export type AuthAdmissionSnapshot = { active: number; trackedPeers: number };
export type AuthAdmissionOptions = {
  maxConcurrent?: number;
  maxRequestsPerPeer?: number;
  maxRequestsPerClient?: number;
  maxRequestsPerTrustedProxy?: number;
  maxRequestsPerWindow?: number;
  peerWindowMs?: number;
  maxTrackedPeers?: number;
  maxTrackedClients?: number;
  proxyPolicy?: ProxyAdmissionPolicy;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
};
export type AuthAdmissionGate = {
  middleware: RequestHandler;
  snapshot: () => AuthAdmissionSnapshot;
};

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${name} must be a positive safe integer`);
  return value;
}
function retryAfterSeconds(milliseconds: number): string {
  return String(Math.max(1, Math.ceil(milliseconds / 1_000)));
}
function rejectAdmission(res: Response, retryAfter: string): void {
  res
    .set("Cache-Control", "no-store")
    .set("Retry-After", retryAfter)
    .status(429)
    .json({ error: "Authentication request is temporarily unavailable" });
}

/** Tracks the complete provider chain even after client disconnect. */
export async function withAuthAdmissionWork<T>(
  res: Response,
  task: () => Promise<T> | T
): Promise<T> {
  const lease = admissionLeases.get(res);
  if (!lease || lease.released) return await task();
  lease.activeWork++;
  try {
    return await task();
  } finally {
    lease.activeWork--;
    if (lease.activeWork === 0) lease.release();
  }
}

/**
 * Before parsing: direct peers have a small quota; reviewed proxies have a
 * larger aggregate plus a genuine client quota. All share bounded process
 * attempts/concurrency and fixed-size maps. Forwarding headers alone cannot
 * partition any quota. Budgets are process-local, not fleet-wide edge limits.
 */
export function createAuthAdmissionGate(
  options: AuthAdmissionOptions = {}
): AuthAdmissionGate {
  const budget = (name: keyof typeof AUTH_ADMISSION_DEFAULTS) =>
    positiveInteger(options[name] ?? AUTH_ADMISSION_DEFAULTS[name], name);
  const maxConcurrent = budget("maxConcurrent");
  const maxRequestsPerPeer = budget("maxRequestsPerPeer");
  const maxRequestsPerClient = budget("maxRequestsPerClient");
  const maxRequestsPerTrustedProxy = budget("maxRequestsPerTrustedProxy");
  const maxRequestsPerWindow = budget("maxRequestsPerWindow");
  const peerWindowMs = budget("peerWindowMs");
  const maxTrackedPeers = budget("maxTrackedPeers");
  const maxTrackedClients = budget("maxTrackedClients");
  const proxyPolicy = validateProxyPolicy(
    options.proxyPolicy ?? readProxyAdmissionPolicy(options.env)
  );
  const now = options.now ?? Date.now;
  const peers = new Map<string, PeerWindow>();
  const clients = new Map<string, PeerWindow>();
  let aggregate: PeerWindow | undefined;
  let active = 0;

  function middleware(req: Request, res: Response, next: NextFunction): void {
    const identity = resolveAdmissionIdentity(req, proxyPolicy);
    if (!identity.allowed) {
      res
        .set("Cache-Control", "no-store")
        .status(403)
        .json({ error: "Authentication request is not admitted" });
      return;
    }
    const at = now();
    for (const map of [peers, clients]) {
      for (const [key, window] of map) {
        if (window.expiresAt <= at) map.delete(key);
      }
    }
    if (!aggregate || aggregate.expiresAt <= at)
      aggregate = { requests: 0, expiresAt: at + peerWindowMs };
    if (active >= maxConcurrent) {
      rejectAdmission(res, "1");
      return;
    }
    if (aggregate.requests >= maxRequestsPerWindow) {
      rejectAdmission(res, retryAfterSeconds(aggregate.expiresAt - at));
      return;
    }
    const peerWindow = peers.get(identity.peer);
    const clientWindow = identity.trustedProxy
      ? clients.get(identity.client)
      : undefined;
    if (
      (!peerWindow && peers.size >= maxTrackedPeers) ||
      (identity.trustedProxy &&
        !clientWindow &&
        clients.size >= maxTrackedClients)
    ) {
      rejectAdmission(res, "1");
      return;
    }
    const peerLimit = identity.trustedProxy
      ? maxRequestsPerTrustedProxy
      : maxRequestsPerPeer;
    const exhausted =
      peerWindow && peerWindow.requests >= peerLimit
        ? peerWindow
        : clientWindow && clientWindow.requests >= maxRequestsPerClient
          ? clientWindow
          : undefined;
    if (exhausted) {
      rejectAdmission(res, retryAfterSeconds(exhausted.expiresAt - at));
      return;
    }

    const charge = (map: Map<string, PeerWindow>, key: string) => {
      const window = map.get(key) ?? {
        requests: 0,
        expiresAt: at + peerWindowMs,
      };
      window.requests++;
      map.set(key, window);
    };
    charge(peers, identity.peer);
    if (identity.trustedProxy) charge(clients, identity.client);
    aggregate.requests++;
    admittedIdentities.set(req, identity);
    active++;
    let lease: AuthAdmissionLease;
    const release = () => {
      if (lease.released) return;
      lease.released = true;
      active--;
      if (admissionLeases.get(res) === lease) admissionLeases.delete(res);
    };
    lease = { activeWork: 0, released: false, release };
    admissionLeases.set(res, lease);
    // Cheap rejections return capacity on response close; active provider work
    // stays occupied until its finally block, even on client abort/error.
    const releaseIfNoActiveWork = () => {
      if (lease.activeWork === 0) release();
    };
    res.once("finish", releaseIfNoActiveWork);
    res.once("close", releaseIfNoActiveWork);
    res.once("error", releaseIfNoActiveWork);
    req.once("aborted", releaseIfNoActiveWork);
    try {
      next();
    } catch (error) {
      releaseIfNoActiveWork();
      throw error;
    }
  }
  return { middleware, snapshot: () => ({ active, trackedPeers: peers.size }) };
}
