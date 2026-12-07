// Author: Grok
import { hkdfSync } from "node:crypto";
import { ENV } from "../_core/env";
import { AdminServiceError } from "./service";

/**
 * Cursor keys are derived from the server-only signing secret, never from a
 * value the holder can read.
 *
 * Cursors used to be signed with the durable-session fingerprint, which is
 * sha256(jti) — and the jti is inside the holder's own JWT. Anyone holding the
 * session could therefore compute the key and mint cursors, including the audit
 * export's `remaining` field, which is what chains an export past its row cap.
 *
 * The purpose string keeps the data-page, audit-export and session-posture
 * cursors in separate key spaces so one cannot be replayed as another.
 */
const CURSOR_KEY_INFO = "circles-admin:cursor-key:v2";

export function deriveCursorKey(
  purpose: string,
  sessionFingerprint: string
): Buffer {
  const secret = ENV.cookieSecret;
  if (Buffer.byteLength(secret, "utf8") < 32) {
    throw new AdminServiceError(
      503,
      "Administrative pagination is temporarily unavailable"
    );
  }
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(secret, "utf8"),
      Buffer.from(sessionFingerprint, "utf8"),
      Buffer.from(`${CURSOR_KEY_INFO}:${purpose}`, "utf8"),
      32
    )
  );
}
