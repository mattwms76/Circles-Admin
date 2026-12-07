// Author: Grok
import type { AdminTransactionalPool } from "./types";

/** Structural readiness is intentionally short-lived and per pool. It never
 * contains, derives, or caches a session, operator role, source membership, or
 * resource authorization result. */
export const SOURCE_READINESS_CACHE_MS = 5_000;

type ReadyStatus = { ready: boolean };
type CacheEntry<T extends ReadyStatus> = {
  expiresAt: number;
  result: Promise<T>;
};

const readinessCache = new WeakMap<
  AdminTransactionalPool,
  CacheEntry<ReadyStatus>
>();

/**
 * Coalesces a bounded structural catalog probe for one pool. A rejected probe
 * is not retained. Callers must perform fresh actor/resource authorization
 * after this function returns.
 */
export function cachedSourceReadiness<T extends ReadyStatus>(
  pool: AdminTransactionalPool,
  inspect: () => Promise<T>,
  now = Date.now()
): Promise<T> {
  const existing = readinessCache.get(pool) as CacheEntry<T> | undefined;
  if (existing && existing.expiresAt > now) return existing.result;

  const result = inspect();
  const entry: CacheEntry<T> = {
    expiresAt: now + SOURCE_READINESS_CACHE_MS,
    result,
  };
  readinessCache.set(pool, entry);
  result.catch(() => {
    if (readinessCache.get(pool) === entry) readinessCache.delete(pool);
  });
  return result;
}

/** Test/rehearsal seam for catalog mutations made in an uncommitted fixture transaction. */
export function clearSourceReadinessCache(pool?: AdminTransactionalPool): void {
  if (pool) readinessCache.delete(pool);
}
