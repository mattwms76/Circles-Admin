// Author: Grok
import type { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { adminDatabaseStatus } from "../db";
import { sourceParityStatus } from "./parity-service";
import { diagnoseSourceParity } from "./schema-drift";
import { circlesAdminSessionsLiveSql } from "./session-retention-query";
import type { AdminIdentity } from "./types";
import type { PostureState, SystemPosture } from "@shared/posture";

export type { PostureState, SystemPosture };

const BACKUP_STALE_AFTER_HOURS = 36;

/**
 * Posture reasons reach the operator's screen and the alert webhook. Driver and network errors can
 * carry SQL text, hostnames or addresses, so a reading failure always gets this fixed text. The
 * detail stays in the server log.
 */
export function readingReason(error: unknown): string {
  // Log the error class only, never its message, so the log stays as safe as the screen.
  console.warn(
    "[admin posture] signal unreadable:",
    error instanceof Error ? error.constructor.name : typeof error
  );
  return "The signal could not be read.";
}

async function databasePosture(pool: Pool): Promise<SystemPosture["database"]> {
  const config = adminDatabaseStatus();
  let waitingClients: number | undefined;
  let totalConnections: number | undefined;
  let driverError: string | null = null;
  try {
    await pool.query("SELECT 1");
  } catch {
    // Never surface the driver message: it can carry host and user details.
    driverError = "The admin database did not answer a probe query.";
  }
  const stats = pool as Pool & {
    totalCount?: number;
    waitingCount?: number;
  };
  if (typeof stats.totalCount === "number") totalConnections = stats.totalCount;
  if (typeof stats.waitingCount === "number")
    waitingClients = stats.waitingCount;

  if (driverError) {
    return {
      state: "warn",
      detail: driverError,
      ...(totalConnections === undefined ? {} : { totalConnections }),
      ...(waitingClients === undefined ? {} : { waitingClients }),
    };
  }
  // Requests queued for a connection mean the pool is saturated: writes will
  // start timing out even though every query eventually succeeds. Checked before
  // the configuration flag because a successful probe already proves reachability.
  const saturated = (waitingClients ?? 0) > 0;
  if (!config.configured && !saturated) {
    return {
      state: "unknown",
      detail: "No admin DATABASE_URL is configured for this deployment.",
      ...(waitingClients === undefined ? {} : { waitingClients }),
    };
  }
  return {
    state: saturated ? "warn" : "ok",
    detail: saturated
      ? `${waitingClients} request(s) are waiting for a database connection.`
      : "The control-plane database answered a probe query.",
    ...(totalConnections === undefined ? {} : { totalConnections }),
    ...(waitingClients === undefined ? {} : { waitingClients }),
  };
}

async function schemaDriftPosture(
  pool: Pool,
  actor: AdminIdentity
): Promise<SystemPosture["schemaDrift"]> {
  try {
    const status = await sourceParityStatus(pool, actor);
    const diagnostics = diagnoseSourceParity(status);
    const findings = diagnostics.issues.length;
    if (findings > 0) {
      return {
        state: "warn",
        detail: `${findings} schema or readiness finding(s) need attention.`,
        findings,
        href: "/data",
      };
    }
    if (!status.ready) {
      return {
        state: "warn",
        detail: "The captured source contract is not marked ready.",
        findings: 0,
        href: "/data",
      };
    }
    return {
      state: "ok",
      detail: "The captured source contract matches the recorded schema.",
      findings: 0,
      href: "/data",
    };
  } catch (error) {
    return {
      state: "unknown",
      detail: readingReason(error),
      href: "/data",
    };
  }
}

async function sessionPosture(pool: Pool): Promise<SystemPosture["sessions"]> {
  try {
    const result = await pool.query(circlesAdminSessionsLiveSql());
    const row = result.rows[0] as
      { active?: number | string; pending_purge?: number | string } | undefined;
    const active = Number(row?.active ?? 0);
    const pendingPurge = Number(row?.pending_purge ?? 0);
    // Retention keeps finished sessions for 30 days as revocation evidence, so a
    // growing pending-purge backlog means the scheduled purge is not running.
    const state: PostureState = pendingPurge > 1_000 ? "warn" : "ok";
    return {
      state,
      detail:
        pendingPurge > 1_000
          ? `${pendingPurge} finished sessions are past retention; the purge is not running.`
          : `${active} live session(s); ${pendingPurge} finished and awaiting retention purge.`,
      active,
      pendingPurge,
    };
  } catch (error) {
    return { state: "unknown", detail: readingReason(error) };
  }
}

async function backupPosture(): Promise<SystemPosture["backup"]> {
  const path = process.env.CIRCLES_BACKUP_HEALTH_FILE?.trim();
  if (!path) {
    // The backup job lives in a separate repository and publishes its result
    // there. Without a configured health file the console cannot see it, and
    // says so rather than assuming everything is fine.
    return {
      state: "unknown",
      detail:
        "Backup health is not wired up; set CIRCLES_BACKUP_HEALTH_FILE to the ops health file.",
      lastSuccessAt: null,
    };
  }
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as {
      lastSuccessAt?: unknown;
    };
    const raw = parsed.lastSuccessAt;
    if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) {
      return {
        state: "unknown",
        detail: "The backup health file has no readable lastSuccessAt.",
        lastSuccessAt: null,
      };
    }
    const ageHours = (Date.now() - Date.parse(raw)) / 3_600_000;
    const stale = ageHours > BACKUP_STALE_AFTER_HOURS;
    return {
      state: stale ? "warn" : "ok",
      detail: stale
        ? `The last successful backup was ${Math.floor(ageHours)} hours ago.`
        : "A recent successful backup is recorded.",
      lastSuccessAt: raw,
    };
  } catch {
    return {
      state: "unknown",
      detail: "The configured backup health file could not be read.",
      lastSuccessAt: null,
    };
  }
}

export async function loadSystemPosture(
  pool: Pool,
  actor: AdminIdentity
): Promise<SystemPosture> {
  const [database, schemaDrift, sessions, backup] = await Promise.all([
    databasePosture(pool),
    schemaDriftPosture(pool, actor),
    sessionPosture(pool),
    backupPosture(),
  ]);
  return {
    database,
    schemaDrift,
    sessions,
    backup,
    checkedAt: new Date().toISOString(),
  };
}
