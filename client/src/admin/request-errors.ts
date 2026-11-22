/** Shared browser-request error helpers for admin workspace state. */
export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export const HTTP_CONFLICT_STATUS = 409;

/**
 * A 409 from the admin API is a concurrency signal: another operator changed
 * the record first. Surface that meaning instead of a generic failure text.
 */
export const CONFLICT_RETRY_MESSAGE =
  "Another operator changed this record. Review the latest data, then try again.";

/**
 * Admin request helpers attach the HTTP status to thrown errors when it is
 * known (AdminRequestError in useAdmin, AdminDataError in useData).
 */
export function errorStatus(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const status = (error as Error & { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

/**
 * Resolve the user-facing message for a failed request. Conflict responses
 * are translated to the shared review-and-retry wording; every other error
 * keeps its own message or falls back to the caller's text.
 */
export function requestErrorMessage(error: unknown, fallback: string): string {
  if (errorStatus(error) === HTTP_CONFLICT_STATUS)
    return CONFLICT_RETRY_MESSAGE;
  return errorMessage(error, fallback);
}
