// Author: Grok
import type { NativeAction } from "./parity";

/** These native operations always require a fresh, same-operator MFA token. */
export const NATIVE_STEP_UP_ACTIONS = [
  "user.suspend",
  "user.unsuspend",
  "post.takedown",
  "post.restore",
  "user.verification",
  "circle.pause",
] as const satisfies readonly NativeAction["type"][];

/** Shared by the request adapter and server route; never an authorization grant. */
export function requiresNativeStepUp(action: string): boolean {
  return NATIVE_STEP_UP_ACTIONS.some(candidate => candidate === action);
}
