import { useState } from "react";
import type { PlatformSettings } from "@shared/admin";
import { settingsEqual } from "@shared/settings-concurrency";

/** The keyed settings workspace owns this draft; incoming data is not its edit baseline. */
export function useSettingsDraft(incoming: PlatformSettings) {
  const [state, setState] = useState(() => ({
    baseline: { ...incoming },
    draft: { ...incoming },
    source: { ...incoming },
    observed: incoming,
    formError: "",
    saved: false,
  }));
  const dirty = !settingsEqual(state.draft, state.baseline);
  if (incoming !== state.observed) {
    // A convergent same-component adjustment adopts fresh data only without local edits.
    setState({
      ...state,
      source: { ...incoming },
      observed: incoming,
      ...(!dirty
        ? { baseline: { ...incoming }, draft: { ...incoming }, formError: "" }
        : {}),
      saved: !dirty && state.saved && settingsEqual(incoming, state.baseline),
    });
  } else if (!dirty && !settingsEqual(state.source, state.baseline)) {
    // Reverting the final local edit also makes the latest snapshot safe to adopt.
    setState({
      ...state,
      baseline: { ...state.source },
      draft: { ...state.source },
      formError: "",
      saved: false,
    });
  }
  const conflict = dirty && !settingsEqual(state.source, state.baseline);

  function update<K extends keyof PlatformSettings>(
    key: K,
    value: PlatformSettings[K]
  ) {
    setState(current => ({
      ...current,
      draft: { ...current.draft, [key]: value },
      saved: false,
      formError: "",
    }));
  }
  function reset() {
    setState(current => ({
      ...current,
      baseline: { ...current.source },
      draft: { ...current.source },
      formError: "",
      saved: false,
    }));
  }
  function confirm(confirmed: PlatformSettings) {
    setState(current => {
      // A different snapshot observed during submission is not proof that our edit was saved.
      if (
        !settingsEqual(current.source, current.baseline) &&
        !settingsEqual(current.source, confirmed)
      ) {
        return { ...current, saved: false };
      }
      return {
        ...current,
        baseline: { ...confirmed },
        draft: { ...confirmed },
        source: { ...confirmed },
        formError: "",
        saved: true,
      };
    });
  }
  function setFormError(formError: string) {
    setState(current => ({ ...current, formError, saved: false }));
  }

  return { ...state, dirty, conflict, update, reset, confirm, setFormError };
}
