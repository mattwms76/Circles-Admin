import express, { type Express, type ErrorRequestHandler } from "express";

/** API clients send uncompressed JSON/forms; never inflate untrusted bodies. */
export function registerRequestBodyMiddleware(app: Express): void {
  // Browser CSP report delivery uses dedicated content types; parse them so
  // the violation endpoint sees structured bodies instead of 415s.
  app.use(
    express.json({
      limit: "1mb",
      inflate: false,
      type: [
        "application/json",
        "application/csp-report",
        "application/reports+json",
      ],
    })
  );
  app.use(express.urlencoded({ limit: "1mb", extended: true, inflate: false }));

  const rejectInvalidBody: ErrorRequestHandler = (error, _req, res, next) => {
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
  app.use(rejectInvalidBody);
}
