import type { NextFunction, Request, RequestHandler, Response } from "express";
import {
  AUTH_BODY_READ_DEADLINE_MS,
  prevalidateRequestBody,
  startRequestBodyDeadline,
} from "./request-body";

export const AUTH_ADMISSION_DEFAULTS = {
  maxConcurrent: 8,
  maxRequestsPerPeer: 10,
  peerWindowMs: 60_000,
  maxTrackedPeers: 1_024,
  bodyReadDeadlineMs: AUTH_BODY_READ_DEADLINE_MS,
} as const;

type PeerWindow = {
  requests: number;
  expiresAt: number;
};

type AuthAdmissionLease = {
  activeWork: number;
  released: boolean;
  release: () => void;
};

const admissionLeases = new WeakMap<Response, AuthAdmissionLease>();

export type AuthAdmissionSnapshot = {
  active: number;
  trackedPeers: number;
};

export type AuthAdmissionOptions = {
  maxConcurrent?: number;
  maxRequestsPerPeer?: number;
  peerWindowMs?: number;
  maxTrackedPeers?: number;
  bodyReadDeadlineMs?: number;
  now?: () => number;
};

export type AuthAdmissionGate = {
  middleware: RequestHandler;
  snapshot: () => AuthAdmissionSnapshot;
};

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`${name} must be a positive integer`);
  return value;
}

function peerKey(req: Pick<Request, "socket">): string {
  const address = req.socket.remoteAddress;
  if (!address || address.length > 128) return "unknown";
  // This comes from Node's accepted socket, never from X-Forwarded-For or a
  // caller-supplied header. Normalize mapped loopback/IPv4 connections so a
  // client cannot double its local allowance by changing address notation.
  return address.startsWith("::ffff:") ? address.slice(7) : address;
}

function retryAfterSeconds(milliseconds: number): string {
  return String(Math.max(1, Math.ceil(milliseconds / 1_000)));
}

function rejectAdmission(res: Response, retryAfter: string): void {
  // The response intentionally has no peer, bearer, origin, or provider detail.
  res
    .set("Cache-Control", "no-store")
    .set("Retry-After", retryAfter)
    .status(429)
    .json({ error: "Authentication request is temporarily unavailable" });
}

/**
 * Runs the full admission-bound asynchronous operation for a protected route.
 *
 * Call this directly around the complete provider/verification chain, before
 * any await that could leave that work untracked. The gate marks the lease as
 * active before `task` is invoked, does not release it for a disconnected
 * client, and releases it exactly once when the task resolves or rejects. It
 * is a no-op wrapper for routes that are not mounted behind an admission gate.
 */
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
 * Applies a small, process-local admission budget before expensive provider or
 * OAuth validation. It bounds both active work and the fixed-window peer map;
 * a reverse proxy may add stronger controls, but untrusted forwarding headers
 * can never partition this process-local budget.
 */
export function createAuthAdmissionGate(
  options: AuthAdmissionOptions = {}
): AuthAdmissionGate {
  const maxConcurrent = positiveInteger(
    options.maxConcurrent ?? AUTH_ADMISSION_DEFAULTS.maxConcurrent,
    "maxConcurrent"
  );
  const maxRequestsPerPeer = positiveInteger(
    options.maxRequestsPerPeer ?? AUTH_ADMISSION_DEFAULTS.maxRequestsPerPeer,
    "maxRequestsPerPeer"
  );
  const peerWindowMs = positiveInteger(
    options.peerWindowMs ?? AUTH_ADMISSION_DEFAULTS.peerWindowMs,
    "peerWindowMs"
  );
  const maxTrackedPeers = positiveInteger(
    options.maxTrackedPeers ?? AUTH_ADMISSION_DEFAULTS.maxTrackedPeers,
    "maxTrackedPeers"
  );
  const bodyReadDeadlineMs = positiveInteger(
    options.bodyReadDeadlineMs ?? AUTH_ADMISSION_DEFAULTS.bodyReadDeadlineMs,
    "bodyReadDeadlineMs"
  );
  const now = options.now ?? Date.now;
  const peers = new Map<string, PeerWindow>();
  let active = 0;

  function pruneExpiredPeers(at: number): void {
    for (const [key, window] of peers) {
      if (window.expiresAt <= at) peers.delete(key);
    }
  }

  function middleware(req: Request, res: Response, next: NextFunction): void {
    // Cheap parser-compatible framing checks do not occupy a scarce auth slot.
    // Route-specific origin/header/state checks may also run before this gate.
    if (!prevalidateRequestBody(req, res)) return;
    const at = now();
    pruneExpiredPeers(at);
    if (active >= maxConcurrent) {
      rejectAdmission(res, "1");
      return;
    }
    const key = peerKey(req);
    let window = peers.get(key);
    if (!window) {
      if (peers.size >= maxTrackedPeers) {
        rejectAdmission(res, "1");
        return;
      }
      window = { requests: 0, expiresAt: at + peerWindowMs };
      peers.set(key, window);
    }
    if (window.requests >= maxRequestsPerPeer) {
      rejectAdmission(res, retryAfterSeconds(window.expiresAt - at));
      return;
    }

    window.requests++;
    active++;
    let lease: AuthAdmissionLease;
    let stopBodyDeadline: () => void = () => undefined;
    const release = () => {
      if (lease.released) return;
      lease.released = true;
      active--;
      stopBodyDeadline();
      res.off("finish", releaseIfNoActiveWork);
      res.off("close", releaseIfNoActiveWork);
      res.off("error", releaseIfNoActiveWork);
      req.off("aborted", releaseIfNoActiveWork);
      req.off("error", releaseIfNoActiveWork);
      req.off("close", releaseIfIncomplete);
      if (admissionLeases.get(res) === lease) admissionLeases.delete(res);
    };
    lease = { activeWork: 0, released: false, release };
    admissionLeases.set(res, lease);

    // A malformed/header rejection never starts provider work, so its response
    // lifecycle can return the slot. Once withAuthAdmissionWork has started,
    // disconnects must not release the slot ahead of the task's finally block.
    const releaseIfNoActiveWork = () => {
      if (lease.activeWork === 0) release();
    };
    // IncomingMessage also emits close on successful body completion; only an
    // incomplete request close may return the slot before route work begins.
    const releaseIfIncomplete = () => {
      if (!req.complete) releaseIfNoActiveWork();
    };
    res.once("finish", releaseIfNoActiveWork);
    res.once("close", releaseIfNoActiveWork);
    res.once("error", releaseIfNoActiveWork);
    req.once("aborted", releaseIfNoActiveWork);
    req.once("error", releaseIfNoActiveWork);
    req.once("close", releaseIfIncomplete);
    stopBodyDeadline = startRequestBodyDeadline(
      req,
      res,
      bodyReadDeadlineMs,
      releaseIfNoActiveWork
    );

    try {
      next();
    } catch (error) {
      releaseIfNoActiveWork();
      throw error;
    }
  }

  return {
    middleware,
    snapshot: () => ({ active, trackedPeers: peers.size }),
  };
}
