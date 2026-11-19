/** An administrative API failure. `status` is the HTTP status when one was received. */
export class AdminDataError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "AdminDataError";
    this.status = status;
  }
}

function failureMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const body = payload as { error?: unknown; message?: unknown };
    if (body.error) return String(body.error);
    if (body.message) return String(body.message);
  }
  return `Request failed (${status}).`;
}

/**
 * The one way the console talks to /api/admin. Requests are authorized by the
 * HttpOnly application cookie, never by browser storage or an Authorization
 * header. Failures throw AdminDataError carrying only the server's own
 * message, which the server writes to be safe to display.
 */
export async function adminFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(path, { ...options, credentials: "include" });
  const payload: unknown = await response
    .json()
    .catch(() => ({ error: "The server returned an unreadable response." }));
  if (!response.ok)
    throw new AdminDataError(
      failureMessage(payload, response.status),
      response.status
    );
  return payload as T;
}
