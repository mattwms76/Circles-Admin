// Author: Grok
import express, { type Express, type ErrorRequestHandler } from "express";

/** Never log parser errors or echo a rejected attacker-controlled body. */
export const rejectInvalidBody: ErrorRequestHandler = (
  error,
  _req,
  res,
  next
) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const status =
    error && typeof error === "object" && "status" in error
      ? error.status
      : undefined;
  const code = status === 413 ? 413 : status === 415 ? 415 : 400;
  const message =
    code === 413
      ? "Request body is too large"
      : code === 415
        ? "Unsupported request encoding"
        : "Invalid request body";
  res.status(code).set("Cache-Control", "no-store").json({ error: message });
};

/** API clients send uncompressed JSON/forms; never inflate untrusted bodies. */
export function registerRequestBodyMiddleware(app: Express): void {
  // The CSP route must be registered first: its admission and 16 KiB parser
  // are independent of this larger authenticated-API body allowance.
  app.use(
    express.json({ limit: "1mb", inflate: false, type: "application/json" })
  );
  app.use(express.urlencoded({ limit: "1mb", extended: true, inflate: false }));
  app.use(rejectInvalidBody);
}
