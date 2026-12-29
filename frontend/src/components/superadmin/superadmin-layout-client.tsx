"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronLeft, LogOut, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminLogoIcon, getSuperadminNav } from "@/components/superadmin/superadmin-nav";
import { superadminTitle } from "@/components/superadmin/superadmin-breadcrumbs";
import { clearToken, getToken } from "@/lib/token";
import { meRequest, type MeUser } from "@/lib/api";
import { clsx } from "clsx";
import { endImpersonationSession, getImpersonateEmail } from "@/lib/impersonation";

function initials(email: string): string {
  const local = email.split("@")[0] ?? "";
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
  return local.slice(0, 2).toUpperCase() || "AD";
}

export function SuperadminLayoutClient({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? "/superadmin";
  const nav = useMemo(() => getSuperadminNav(), []);
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [impersonateEmail, setImpersonateEmail] = useState<string | null>(null);

  useEffect(() => {
    setImpersonateEmail(getImpersonateEmail());
  }, []);

  useEffect(() => {
    const t = getToken();
    if (!t) {
      setLoading(false);
      return;
    }
    meRequest(t)
      .then(setUser)
      .catch(() => {
        clearToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  const endImpersonate = useCallback(() => {
    if (!endImpersonationSession()) {
      setImpersonateEmail(null);
      return;
    }
    setImpersonateEmail(null);
    const t = getToken();
    if (t) {
      meRequest(t)
        .then(setUser)
        .catch(() => {
          clearToken();
          setUser(null);
        });
    }
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f3f2ef]">
        <p className="text-[13px] text-muted">Loading…</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f3f2ef] px-6">
        <p className="text-[13px] text-muted">Sign in to continue.</p>
        <Link href="/login" className="text-[13px] text-[#2563eb] underline">
          Sign in
        </Link>
      </div>
    );
  }

  if (user.role !== "superadmin") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#f3f2ef] px-6">
        <p className="text-center text-[13px] text-muted">Access denied. This area is for superadmin only.</p>
        <Link href="/" className="text-[13px] text-accent underline">
          Back to dashboard
        </Link>
      </div>
    );
  }

  const title = superadminTitle(pathname);

  return (
    <div className="flex min-h-screen bg-[#f3f2ef] text-ink">
      {/* Sidebar — dark navy per 21-admin.html */}
      <aside className="fixed left-0 top-0 z-20 flex h-screen w-[220px] flex-shrink-0 flex-col bg-[#0f172a]">
        <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 pb-3.5 pt-[18px]">
          <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-[7px] bg-[#2563eb]">
            <AdminLogoIcon />
          </div>
          <div className="flex flex-col gap-px">
            <span className="text-[13px] font-semibold tracking-tight text-white">Mnemoniqa</span>
            <span className="w-fit rounded bg-[#2563eb] px-1.5 py-px text-[9px] font-semibold uppercase tracking-wider text-white">
              Superadmin
            </span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-2.5">
          {nav.map((section, si) => (
            <div key={section.title}>
              <div
                className={clsx(
                  "px-2.5 pb-1.5 pt-3 text-[10px] font-medium uppercase tracking-[0.09em] text-white/30",
                  si === 0 && "pt-1",
                )}
              >
                {section.title}
              </div>
              <ul className="space-y-px">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const activeLink =
                    item.href === "/superadmin"
                      ? pathname === "/superadmin"
                      : pathname === item.href || pathname.startsWith(`${item.href}/`);

                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={clsx(
                          "flex items-center gap-2 rounded-lg px-2.5 py-[7px] text-[12px] transition-colors",
                          activeLink ? "bg-[#1d4ed8] font-medium text-white" : "text-white/70 hover:bg-[#1e293b] hover:text-white",
                        )}
                      >
                        <Icon className="size-3.5 shrink-0 opacity-60" strokeWidth={1.25} />
                        <span className="flex-1 truncate">{item.label}</span>
                        {item.badge ? (
                          <span
                            className={clsx(
                              "rounded-full px-1.5 py-px text-[10px] font-medium text-white/70",
                              item.badgeTone === "red" && "bg-red-600 text-white",
                              item.badgeTone === "yellow" && "bg-amber-600 text-white",
                              (!item.badgeTone || item.badgeTone === "neutral") && "bg-white/10",
                            )}
                          >
                            {item.badge}
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}

          <div className="mx-2.5 my-2 h-px bg-white/[0.06]" />

          <Link
            href="/"
            className="flex items-center gap-2 rounded-lg px-2.5 py-[7px] text-[12px] text-white/40 transition-colors hover:bg-[#1e293b] hover:text-white/70"
          >
            <ChevronLeft className="size-3.5 shrink-0" strokeWidth={1.25} />
            Exit to dashboard
          </Link>
        </nav>

        <div className="flex items-center gap-2 border-t border-white/[0.06] px-3.5 py-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#2563eb] text-[10px] font-bold text-white">
            {initials(user.email)}
          </div>
          <div className="min-w-0 flex-1">
            <strong className="block truncate text-[12px] font-medium text-white">{user.email}</strong>
            <span className="text-[11px] text-white/60">Superadmin</span>
          </div>
          <button
            type="button"
            className="ml-auto text-white/35 hover:text-white/70"
            title="Sign out"
            onClick={() => {
              clearToken();
              router.replace("/login");
            }}
          >
            <LogOut className="size-4" strokeWidth={1.5} />
          </button>
        </div>
      </aside>

      <div className="ml-[220px] flex min-h-screen flex-1 flex-col">
        {impersonateEmail ? (
          <div className="flex items-center gap-2.5 border-b border-[#bfdbfe] bg-[#dbeafe] px-6 py-2 text-[12px] text-[#1a56b0]">
            <span>
              You are impersonating <strong>{impersonateEmail}</strong> — all actions are logged
            </span>
            <button type="button" className="ml-auto text-[11px] font-medium underline" onClick={endImpersonate}>
              End session
            </button>
          </div>
        ) : null}

        <header className="sticky top-0 z-10 flex h-[50px] shrink-0 items-center gap-3 border-b border-border bg-bg px-6">
          <div className="flex items-center gap-1.5 text-[12px] text-subtle">
            <span>Admin</span>
            <span className="text-border2">›</span>
            <span className="font-medium text-ink">{title}</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-subtle" strokeWidth={1.5} />
              <input
                type="search"
                disabled
                placeholder="Search (soon)"
                className="h-[30px] w-[220px] rounded-lg border border-border2 bg-bg2 py-0 pl-8 pr-2.5 text-[12px] text-ink placeholder:text-subtle focus:border-[#3b82f6] focus:outline-none disabled:opacity-60"
              />
            </div>
            <Link
              href="/superadmin/alerts"
              className="relative flex size-[30px] items-center justify-center rounded-lg border border-border2 text-muted hover:bg-bg2"
              aria-label="Alerts"
            >
              <Bell className="size-3.5" strokeWidth={1.25} />
              <span className="absolute right-1 top-1 size-1.5 rounded-full bg-red-600 ring-2 ring-bg" />
            </Link>
          </div>
        </header>

        <main className="min-w-0 flex-1 overflow-x-hidden p-4 sm:p-6">
          <div className="mx-auto w-full max-w-[1600px] min-w-0">{children}</div>
        </main>
      </div>
    </div>
  );
}
