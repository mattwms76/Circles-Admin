export const AUTH_INTENT_HEADER = "x-circles-auth-intent";
export const AUTH_INTENTS_HEADER = "x-circles-auth-intents";
export const AUTH_INTENT_LIMIT = 64;
export const AUTH_INTENT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validAuthIntent(value: unknown): value is string {
  return typeof value === "string" && AUTH_INTENT_ID_PATTERN.test(value);
}
