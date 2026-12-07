// Author: Grok
/** Number of Unicode code points, matching how the database counts characters. */
export function codePoints(value: string): number {
  return Array.from(value).length;
}

/** Control characters and bidirectional overrides, which can make text display misleadingly. */
const CONTROL =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;

/**
 * Trims and checks free text. Newlines are allowed when `multiline`, every other
 * control character is refused, and the length is counted in code points.
 */
export function cleanText(
  value: unknown,
  min: number,
  max: number,
  multiline = false
): string | null {
  if (typeof value !== "string") return null;
  const text = value.normalize("NFC").trim();
  const length = codePoints(text);
  if (length < min || length > max) return null;
  if (CONTROL.test(text)) return null;
  if (!multiline && /[\r\n]/.test(text)) return null;
  return text;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** True when the object has no key outside `allowed`. */
export function onlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[]
): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

export type Validated<T> =
  { ok: true; value: T } | { ok: false; error: string };

export const NUMERIC_ID = /^[1-9][0-9]{0,9}$/;
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
