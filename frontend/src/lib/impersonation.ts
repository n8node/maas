import { setToken } from "@/lib/token";

export const IMPERSONATE_EMAIL_KEY = "mnq_impersonate_email";
export const SUPERADMIN_TOKEN_BACKUP_KEY = "mnq_superadmin_token_backup";

export function startImpersonationSession(superadminToken: string, impersonationToken: string, targetEmail: string): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(SUPERADMIN_TOKEN_BACKUP_KEY, superadminToken);
    setToken(impersonationToken);
    sessionStorage.setItem(IMPERSONATE_EMAIL_KEY, targetEmail);
  } catch {
    /* ignore */
  }
}

/** Restores superadmin token and clears impersonation markers. Returns true if a backup existed. */
export function endImpersonationSession(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const backup = sessionStorage.getItem(SUPERADMIN_TOKEN_BACKUP_KEY);
    if (!backup) return false;
    setToken(backup);
    sessionStorage.removeItem(SUPERADMIN_TOKEN_BACKUP_KEY);
    sessionStorage.removeItem(IMPERSONATE_EMAIL_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getImpersonateEmail(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return sessionStorage.getItem(IMPERSONATE_EMAIL_KEY);
  } catch {
    return null;
  }
}
