import type { CookieOptions, Request } from "express";
import {
  COOKIE_NAME,
  LEGACY_SESSION_COOKIE,
  LOCAL_SESSION_COOKIE,
} from "@shared/const";
import { configuredAdminOrigins } from "../admin/config";

/** No forwarding header or sibling Host can downgrade a public HTTPS cookie. */
export function isCanonicalLocalHttp(req: Request): boolean {
  const origin = req.headers.origin;
  const host = req.headers.host;
  const canonical = `http://${host}`;
  return (
    req.protocol === "http" &&
    configuredAdminOrigins().has(canonical) &&
    (origin === undefined || origin === canonical)
  );
}
export function sessionCookieName(req: Request): string {
  return isCanonicalLocalHttp(req) ? LOCAL_SESSION_COOKIE : COOKIE_NAME;
}
export function getSessionCookieOptions(req: Request): CookieOptions {
  return isCanonicalLocalHttp(req)
    ? { httpOnly: true, path: "/", sameSite: "lax", secure: false }
    : { httpOnly: true, path: "/", sameSite: "none", secure: true };
}
/** Preserve every occurrence, including duplicates hidden by cookie.parse. */
export function cookieValues(
  header: string | undefined,
  name: string
): string[] {
  return (header ?? "").split(";").flatMap(part => {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) return [];
    const raw = part.slice(separator + 1).trim();
    try {
      return [decodeURIComponent(raw)];
    } catch {
      return [raw];
    }
  });
}
export function presentedSessionCookies(req: Request): string[] {
  const names = [
    COOKIE_NAME,
    LEGACY_SESSION_COOKIE,
    ...(isCanonicalLocalHttp(req) ? [LOCAL_SESSION_COOKIE] : []),
  ];
  return names.flatMap(name => cookieValues(req.headers.cookie, name));
}
