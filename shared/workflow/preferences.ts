// Author: Grok
import type { AdminRole, PageKey } from "../admin";
import { isRecord, onlyKeys, type Validated } from "./text";

export const DENSITIES = ["comfortable", "compact"] as const;
export const QUEUE_STATUSES = ["open", "actioned", "dismissed"] as const;
export const LANDING_PAGES: readonly PageKey[] = [
  "overview",
  "reports",
  "users",
  "circles",
  "content",
  "live",
  "analytics",
  "audit",
];

export interface OperatorPreferences {
  density: (typeof DENSITIES)[number];
  defaultQueue: (typeof QUEUE_STATUSES)[number];
  landingPage: PageKey;
  onboardingDismissed: boolean;
  onboardingDone: string[];
}

export const DEFAULT_PREFERENCES: OperatorPreferences = {
  density: "comfortable",
  defaultQueue: "open",
  landingPage: "overview",
  onboardingDismissed: false,
  onboardingDone: [],
};

export interface OnboardingStep {
  key: string;
  label: string;
  detail: string;
  page: PageKey | null;
  roles: readonly AdminRole[];
}

const ALL: readonly AdminRole[] = ["owner", "admin", "moderator", "analyst"];
const ACTORS: readonly AdminRole[] = ["owner", "admin", "moderator"];
const MANAGERS: readonly AdminRole[] = ["owner", "admin"];

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    key: "overview",
    label: "Read the Overview",
    detail: "See what is waiting, and how long it has waited.",
    page: "overview",
    roles: ALL,
  },
  {
    key: "reports",
    label: "Open the Reports queue",
    detail: "Triage reports; bulk actions only cover reversible decisions.",
    page: "reports",
    roles: ACTORS,
  },
  {
    key: "analytics",
    label: "Look at Analytics",
    detail: "Retained measurements for the community.",
    page: "analytics",
    roles: ALL,
  },
  {
    key: "audit",
    label: "Review the Audit log",
    detail: "Every action is recorded; this is where you can check them.",
    page: "audit",
    roles: MANAGERS,
  },
  {
    key: "settings",
    label: "Check Settings",
    detail: "Feature settings, decision reasons, watchlist and announcements.",
    page: "settings",
    roles: MANAGERS,
  },
  {
    key: "palette",
    label: "Try the command palette",
    detail: "Press Ctrl+K (or Cmd+K) to jump anywhere or run an action.",
    page: null,
    roles: ALL,
  },
];

export function onboardingStepsFor(role: AdminRole): OnboardingStep[] {
  return ONBOARDING_STEPS.filter(step => step.roles.includes(role));
}

const STEP_KEYS = ONBOARDING_STEPS.map(step => step.key);

/** Validates a partial update. Unknown keys and out-of-range values are refused. */
export function validatePreferencePatch(
  raw: unknown
): Validated<Partial<OperatorPreferences>> {
  if (
    !isRecord(raw) ||
    !onlyKeys(raw, [
      "density",
      "defaultQueue",
      "landingPage",
      "onboardingDismissed",
      "onboardingDone",
    ]) ||
    Object.keys(raw).length === 0
  )
    return { ok: false, error: "Invalid preferences request" };
  const patch: Partial<OperatorPreferences> = {};
  if (raw.density !== undefined) {
    if (!(DENSITIES as readonly unknown[]).includes(raw.density))
      return { ok: false, error: "Unknown density" };
    patch.density = raw.density as OperatorPreferences["density"];
  }
  if (raw.defaultQueue !== undefined) {
    if (!(QUEUE_STATUSES as readonly unknown[]).includes(raw.defaultQueue))
      return { ok: false, error: "Unknown default queue" };
    patch.defaultQueue =
      raw.defaultQueue as OperatorPreferences["defaultQueue"];
  }
  if (raw.landingPage !== undefined) {
    if (!(LANDING_PAGES as readonly unknown[]).includes(raw.landingPage))
      return { ok: false, error: "Unknown landing page" };
    patch.landingPage = raw.landingPage as PageKey;
  }
  if (raw.onboardingDismissed !== undefined) {
    if (typeof raw.onboardingDismissed !== "boolean")
      return { ok: false, error: "Invalid onboarding flag" };
    patch.onboardingDismissed = raw.onboardingDismissed;
  }
  if (raw.onboardingDone !== undefined) {
    const done = raw.onboardingDone;
    if (
      !Array.isArray(done) ||
      done.length > STEP_KEYS.length ||
      done.some(
        item => typeof item !== "string" || !STEP_KEYS.includes(item)
      ) ||
      new Set(done).size !== done.length
    )
      return { ok: false, error: "Invalid onboarding progress" };
    patch.onboardingDone = [...done] as string[];
  }
  return { ok: true, value: patch };
}

/** Stored preferences are untrusted too: anything unreadable falls back to defaults. */
export function readPreferences(stored: unknown): OperatorPreferences {
  if (!isRecord(stored)) return { ...DEFAULT_PREFERENCES };
  const parsed = validatePreferencePatch(stored);
  return {
    ...DEFAULT_PREFERENCES,
    ...(parsed.ok ? parsed.value : {}),
  };
}

/** A role with no access to a landing page falls back to the Overview. */
export function landingPageFor(
  preferences: OperatorPreferences,
  role: AdminRole
): PageKey {
  const page = preferences.landingPage;
  if (page === "audit" && role !== "owner" && role !== "admin")
    return "overview";
  if (page === "reports" && role === "analyst") return "overview";
  return page;
}
