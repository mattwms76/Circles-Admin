// Author: Grok
import * as React from "react";
import { api } from "./useAdmin";
import { adminSessionEpoch } from "./session-loss";
import { stepUpHeaders } from "./step-up";
import { parseRetainedMetricsWindow } from "@shared/retained-metrics";
import type { RetainedMetricsLoader } from "../pages/admin/RetainedMetricsPanel";

/** Nonsecret epoch/actor key is affinity only. Authority is always server-derived. */
export function useRetainedMetrics(
  accountKey: string | undefined,
  enabled: boolean
): RetainedMetricsLoader | undefined {
  return React.useMemo(() => {
    if (!enabled || !accountKey) return undefined;
    const boundEpoch = adminSessionEpoch();
    return async (window, options) => {
      if (boundEpoch !== adminSessionEpoch() || options?.signal?.aborted)
        throw new DOMException("Obsolete account request", "AbortError");
      const interval = parseRetainedMetricsWindow(window);
      const query = new URLSearchParams({
        from: interval.from,
        to: interval.to,
      });
      const response = await api<unknown>(
        `/api/admin/retained-metrics?${query}`,
        { method: "GET", signal: options?.signal, headers: stepUpHeaders() }
      );
      if (boundEpoch !== adminSessionEpoch() || options?.signal?.aborted)
        throw new DOMException("Obsolete account response", "AbortError");
      return response;
    };
  }, [accountKey, enabled]);
}
