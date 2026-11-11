import express, {
  type Express,
  type ErrorRequestHandler,
  type Request,
  type Response,
} from "express";

export const REQUEST_BODY_LIMIT_BYTES = 1_024 * 1_024;
export const AUTH_BODY_READ_DEADLINE_MS = 5_000;

function hasBody(req: Request): boolean {
  return (
    req.headers?.["content-length"] !== undefined ||
    req.headers?.["transfer-encoding"] !== undefined
  );
}

function rejectFraming(
  req: Request,
  res: Response,
  status: number,
  message: string
): void {
  if (!req.complete) {
    res.set("Connection", "close");
    res.once("finish", () => req.destroy());
  }
  res.status(status).set("Cache-Control", "no-store").json({ error: message });
}

/** Only reject framing that the existing JSON/form parsers would reject. */
export function prevalidateRequestBody(req: Request, res: Response): boolean {
  if (!hasBody(req)) return true;
  if (!req.is(["application/json", "application/x-www-form-urlencoded"]))
    return true;
  const encoding = req.headers["content-encoding"];
  if (encoding && String(encoding).toLowerCase() !== "identity") {
    rejectFraming(req, res, 415, "Unsupported request encoding");
    return false;
  }
  const length = req.headers["content-length"];
  if (
    typeof length === "string" &&
    /^\d+$/.test(length) &&
    Number(length) > REQUEST_BODY_LIMIT_BYTES
  ) {
    rejectFraming(req, res, 413, "Request body is too large");
    return false;
  }
  return true;
}

/**
 * Absolute wall-clock read deadline, not an idle timeout: trickled bytes cannot
 * extend it. It ends at body completion and never times out provider work.
 * The response closes the incomplete connection instead of draining forever.
 */
export function startRequestBodyDeadline(
  req: Request,
  res: Response,
  deadlineMs: number,
  onDeadline: () => void
): () => void {
  if (!hasBody(req) || req.readableEnded) return () => undefined;
  let timer: ReturnType<typeof setTimeout>;
  const cleanup = () => {
    clearTimeout(timer);
    req.off("end", cleanup);
    req.off("aborted", cleanup);
    req.off("close", cleanup);
    req.off("error", cleanup);
    res.off("finish", cleanup);
    res.off("close", cleanup);
    res.off("error", cleanup);
  };
  timer = setTimeout(() => {
    cleanup();
    onDeadline();
    if (res.destroyed || res.writableEnded) return;
    // Never write another response after headers; still terminate the reader.
    if (res.headersSent) {
      req.destroy();
      return;
    }
    res.once("finish", () => req.destroy());
    res
      .status(408)
      .set("Cache-Control", "no-store")
      .set("Connection", "close")
      .json({ error: "Request body read timed out" });
  }, deadlineMs);
  timer.unref();
  req.once("end", cleanup);
  req.once("aborted", cleanup);
  req.once("close", cleanup);
  req.once("error", cleanup);
  res.once("finish", cleanup);
  res.once("close", cleanup);
  res.once("error", cleanup);
  return cleanup;
}

/** API clients send uncompressed JSON/forms; never inflate untrusted bodies. */
export function registerRequestBodyMiddleware(app: Express): void {
  app.use(express.json({ limit: REQUEST_BODY_LIMIT_BYTES, inflate: false }));
  app.use(
    express.urlencoded({
      limit: REQUEST_BODY_LIMIT_BYTES,
      extended: true,
      inflate: false,
    })
  );

  const rejectInvalidBody: ErrorRequestHandler = (error, _req, res, next) => {
    // Aborting a timed-out/incomplete read can make the parser report an error
    // after the sanitized response. Do not forward it to Express's raw logger.
    if (res.destroyed || res.writableEnded) return;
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
