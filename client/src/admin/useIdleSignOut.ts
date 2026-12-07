// Author: Grok
import { useEffect, useRef } from "react";

/** Live sessions are capped at 30 minutes upstream; an idle console should not outlive that. */
export const IDLE_SIGN_OUT_MS = 30 * 60 * 1_000;
export const IDLE_WARNING_LEAD_MS = 60 * 1_000;

const ACTIVITY_EVENTS = [
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
] as const;

type Options = {
  enabled: boolean;
  onWarn: (secondsLeft: number) => void;
  onIdle: () => void;
  idleMs?: number;
  warnLeadMs?: number;
};

/**
 * Signs an operator out after a period with no pointer, keyboard, wheel or touch
 * input. A warning fires one lead interval earlier; any input afterwards cancels the
 * sign-out and re-arms both timers. Disabled (demo) workspaces never arm a timer.
 */
export function useIdleSignOut({
  enabled,
  onWarn,
  onIdle,
  idleMs = IDLE_SIGN_OUT_MS,
  warnLeadMs = IDLE_WARNING_LEAD_MS,
}: Options) {
  const warn = useRef(onWarn);
  const idle = useRef(onIdle);
  warn.current = onWarn;
  idle.current = onIdle;

  useEffect(() => {
    if (!enabled) return;
    const lead = Math.min(warnLeadMs, idleMs);
    let warnTimer: number | undefined;
    let idleTimer: number | undefined;

    const arm = () => {
      window.clearTimeout(warnTimer);
      window.clearTimeout(idleTimer);
      warnTimer = window.setTimeout(
        () => warn.current(Math.round(lead / 1_000)),
        idleMs - lead
      );
      idleTimer = window.setTimeout(() => idle.current(), idleMs);
    };

    arm();
    for (const name of ACTIVITY_EVENTS)
      window.addEventListener(name, arm, { passive: true });
    return () => {
      window.clearTimeout(warnTimer);
      window.clearTimeout(idleTimer);
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, arm);
    };
  }, [enabled, idleMs, warnLeadMs]);
}
