import { isAdminRole, type AdminRole } from "@shared/admin";
import type { AdminQueryClient } from "./types";

/** Small pure helpers for reading database rows and normalising catalog text. */

export type Row = Record<string, unknown>;

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** An ISO timestamp; anything unparseable becomes the epoch rather than throwing. */
export function date(value: unknown): string {
  const parsed =
    value instanceof Date
      ? value
      : new Date(typeof value === "string" ? value : 0);
  return Number.isNaN(parsed.getTime())
    ? new Date(0).toISOString()
    : parsed.toISOString();
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** postgres "t"/true/1 as a boolean. */
export function normalizedBoolean(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

export function normalizedWhitespace(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A literal-substring ILIKE pattern: % _ and \ in the input never act as wildcards. */
export function escapeLike(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

export async function rows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[] = []
): Promise<Row[]> {
  return (await client.query(sql, values)).rows;
}

/**
 * A role read back from the admin schema. The tables carry a CHECK constraint,
 * so anything else means the database and this code have drifted: fail
 * instead of passing an unknown role onward.
 */
export function adminRole(value: unknown): AdminRole {
  if (!isAdminRole(value)) throw new Error("Unexpected administrative role");
  return value;
}
