/** Persisted onboarding progress (1 = signed up … 4 = created first instance). */
export const ONBOARDING_PROGRESS_KEY = "mnemoniqa_onboarding_progress";

/** When set, the sticky onboarding bar is hidden. */
export const ONBOARDING_BAR_HIDDEN_KEY = "mnemoniqa_onboarding_bar_hidden";

export function readOnboardingProgress(): number {
  if (typeof window === "undefined") return 1;
  try {
    const v = parseInt(window.localStorage.getItem(ONBOARDING_PROGRESS_KEY) ?? "", 10);
    if (Number.isFinite(v) && v >= 1 && v <= 4) return v;
  } catch {
    /* ignore */
  }
  return 1;
}

/** Persists the maximum completed milestone (see welcome flow). */
export function writeOnboardingProgressMax(step: number): void {
  if (typeof window === "undefined") return;
  try {
    const cur = readOnboardingProgress();
    const next = Math.max(cur, Math.min(4, Math.max(1, step)));
    window.localStorage.setItem(ONBOARDING_PROGRESS_KEY, String(next));
  } catch {
    /* ignore */
  }
}

export function readOnboardingBarHidden(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(ONBOARDING_BAR_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeOnboardingBarHidden(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ONBOARDING_BAR_HIDDEN_KEY, "1");
  } catch {
    /* ignore */
  }
}

export function markOnboardingInstanceCreated(): void {
  writeOnboardingProgressMax(4);
}
