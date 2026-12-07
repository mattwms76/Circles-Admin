// Author: Grok
/**
 * The exact routine signatures the admin server invokes.
 *
 * Readiness used to ask only whether a function NAME was executable. `has_function_privilege`
 * matches any overload, so a database carrying the immutable baseline (10-argument routines,
 * no application binding) reported `sourceWritesReady: true` while every native action failed
 * at call time, because the server invokes the 11-argument app-bound successors.
 *
 * The successors ship in
 * integration/prepared-security-20261027/004_native_application_binding.sql, which replaces the
 * sealed routine interface only. Until that artifact is applied, native writes must report
 * unavailable rather than ready.
 *
 * These strings are routine argument types in PostgreSQL order, resolvable exactly with
 * `to_regprocedure()`.
 */
export const NATIVE_ACTION_SIGNATURES: Readonly<Record<string, string>> =
  Object.freeze({
    native_profile_correct:
      "uuid, text, text, text, uuid, text, text, integer, text, text, text",
    native_circle_home:
      "uuid, text, text, text, uuid, text, text, integer, text, jsonb",
    native_circle_pin:
      "uuid, text, text, text, uuid, text, text, integer, integer",
    native_membership_approve:
      "uuid, text, text, text, uuid, text, text, integer, integer",
    native_membership_role:
      "uuid, text, text, text, uuid, text, text, integer, integer, text",
    native_membership_remove:
      "uuid, text, text, text, uuid, text, text, integer, integer",
    native_moderation_resolve:
      "uuid, text, text, text, uuid, text, text, integer, integer, text",
    native_stream_force_end:
      "uuid, text, text, text, uuid, text, text, integer",
  });

/** `circles_admin.fn(type, type)` — directly resolvable by `to_regprocedure`. */
export function routineIdentity(name: string, argTypes: string): string {
  return `circles_admin.${name}(${argTypes})`;
}
