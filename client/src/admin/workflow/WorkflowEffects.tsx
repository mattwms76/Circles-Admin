// Author: Grok
import * as React from "react";
import type { PageKey } from "@shared/admin";
import {
  landingPageFor,
  onboardingStepsFor,
} from "@shared/workflow/preferences";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CommandPalette,
  THEME_TOGGLE_EVENT,
  type PaletteAction,
} from "./CommandPalette";
import { toast } from "sonner";
import { messageOf } from "./format";
import { PreferencesPanel } from "./PreferencesPanel";
import { useWorkflow } from "./WorkflowProvider";

export const OPEN_PALETTE_EVENT = "circles-admin:open-palette";
export const OPEN_PREFERENCES_EVENT = "circles-admin:open-preferences";

const DEMO_EXCLUDED: readonly PaletteAction[] = ["sign-out"];
const NONE_EXCLUDED: readonly PaletteAction[] = [];

/** Pages that complete a getting-started step when first visited. */
const VISIT_STEPS: readonly PageKey[] = [
  "overview",
  "reports",
  "analytics",
  "audit",
  "settings",
];

/**
 * The behaviour that needs the workflow provider but renders almost nothing: the
 * operator's landing page, getting-started progress, the command palette and the
 * preferences dialog. It sits inside the provider and is driven by the page the
 * router has accepted, so it never navigates around the unsaved-changes guard.
 */
export function WorkflowEffects({
  page,
  atRoot,
  hasDeepLink,
  onGo,
  onSignOut,
}: {
  page: PageKey;
  /** True when the current location is exactly "/". */
  atRoot: boolean;
  hasDeepLink: boolean;
  onGo: (page: PageKey, search?: string) => void;
  onSignOut: () => void;
}) {
  const workflow = useWorkflow();
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [prefsOpen, setPrefsOpen] = React.useState(false);
  const landed = React.useRef(false);
  const reportedSteps = React.useRef(new Set<string>());
  const { preferences, preferencesReady, role, mode } = workflow;
  // Kept current every render so the landing effect can run once, when
  // preferences are ready, without listing values that change on every page.
  const landing = React.useRef({
    atRoot,
    hasDeepLink,
    preferences,
    role,
    onGo,
  });
  landing.current = { atRoot, hasDeepLink, preferences, role, onGo };

  React.useEffect(() => {
    if (!preferencesReady || landed.current) return;
    landed.current = true;
    const current = landing.current;
    if (!current.atRoot || current.hasDeepLink) return;
    const target = landingPageFor(current.preferences, current.role);
    if (target !== "overview") current.onGo(target);
  }, [preferencesReady]);

  const markStep = React.useCallback(
    (key: string) => {
      if (!preferencesReady || preferences.onboardingDismissed) return;
      if (!onboardingStepsFor(role).some(step => step.key === key)) return;
      if (preferences.onboardingDone.includes(key)) return;
      void workflow
        .savePreferences({
          onboardingDone: [...preferences.onboardingDone, key],
        })
        .then(() => {
          reportedSteps.current.delete(key);
        })
        .catch(cause => {
          if (reportedSteps.current.has(key)) return;
          reportedSteps.current.add(key);
          toast.error(
            messageOf(
              cause,
              "That getting-started step could not be saved. It will be tried again."
            )
          );
        });
    },
    [preferencesReady, preferences, role, workflow]
  );

  React.useEffect(() => {
    if (VISIT_STEPS.includes(page)) markStep(page);
  }, [page, markStep]);

  const openPalette = React.useCallback(() => {
    if (document.querySelector("[role='dialog']")) return;
    setPaletteOpen(true);
    markStep("palette");
  }, [markStep]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if ((event.metaKey || event.ctrlKey) && event.key === "/") {
        event.preventDefault();
        openPalette();
      }
    };
    const onOpenPalette = () => openPalette();
    const onOpenPrefs = () => setPrefsOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpenPalette);
    window.addEventListener(OPEN_PREFERENCES_EVENT, onOpenPrefs);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpenPalette);
      window.removeEventListener(OPEN_PREFERENCES_EVENT, onOpenPrefs);
    };
  }, [openPalette]);

  const onAction = React.useCallback(
    (action: PaletteAction) => {
      if (action === "toggle-theme")
        window.dispatchEvent(new CustomEvent(THEME_TOGGLE_EVENT));
      else if (action === "sign-out") onSignOut();
      else if (action === "preferences") setPrefsOpen(true);
      else if (action === "open-reports") onGo("reports");
    },
    [onGo, onSignOut]
  );

  return (
    <>
      <CommandPalette
        role={role}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onGo={onGo}
        onAction={onAction}
        excludeActions={mode === "demo" ? DEMO_EXCLUDED : NONE_EXCLUDED}
      />
      <Dialog open={prefsOpen} onOpenChange={setPrefsOpen}>
        <DialogContent aria-label="My preferences">
          <DialogHeader>
            <DialogTitle>My preferences</DialogTitle>
            <DialogDescription>
              How the console looks and where it starts for you.
            </DialogDescription>
          </DialogHeader>
          <PreferencesPanel />
        </DialogContent>
      </Dialog>
    </>
  );
}
