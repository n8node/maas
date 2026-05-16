"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";

const logoIcon = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <circle cx="4" cy="8" r="2" fill="white" opacity="0.9" />
    <circle cx="12" cy="4" r="1.5" fill="white" opacity="0.6" />
    <circle cx="12" cy="12" r="1.5" fill="white" opacity="0.6" />
    <line x1="6" y1="8" x2="10.5" y2="4.5" stroke="white" strokeWidth="0.8" opacity="0.5" />
    <line x1="6" y1="8" x2="10.5" y2="11.5" stroke="white" strokeWidth="0.8" opacity="0.5" />
  </svg>
);

function initialsFromEmail(email: string): string {
  const local = email.split("@")[0] ?? "?";
  if (local.length >= 2) return local.slice(0, 2).toUpperCase();
  return (local[0] ?? "?").toUpperCase();
}

type Props = {
  userEmail: string;
  planLabel: string;
  /** Shown next to Instances until API exists. */
  instanceCount?: number;
  agentCount?: number;
  /** Total stored originals (memory_stored_files); null = unknown / loading. */
  storedFilesCount?: number | null;
  isSuperadmin?: boolean;
  onLogout?: () => void;
  onHelpClick?: () => void;
};

export function DashboardSidebar({
  userEmail,
  planLabel,
  instanceCount = 0,
  agentCount = 0,
  storedFilesCount = null,
  isSuperadmin,
  onLogout,
  onHelpClick,
}: Props) {
  const pathname = usePathname();
  const homeActive = pathname === "/";
  const billingActive = pathname === "/billing";
  const instancesActive = pathname === "/instances" || pathname.startsWith("/instances/");
  const agentsActive = pathname === "/agents" || pathname.startsWith("/agents/");
  const filesActive = pathname === "/files" || pathname.startsWith("/files/");
  const tasksActive = pathname === "/tasks" || pathname.startsWith("/tasks/");
  const webhooksActive = pathname === "/webhooks" || pathname.startsWith("/webhooks/");
  const apiKeysActive = pathname === "/api-keys";
  const docsActive = pathname === "/docs" || pathname.startsWith("/docs/");
  const mcpConnectActive = pathname === "/mcp-connect" || pathname.startsWith("/mcp-connect/");
  const llmSettingsActive = pathname === "/settings/llm";

  return (
    <aside className="fixed left-0 top-0 z-20 flex h-screen w-[220px] shrink-0 flex-col border-r border-border bg-bg">
      <div className="flex items-center gap-2 border-b border-border px-5 pb-4 pt-5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink">{logoIcon}</div>
        <span className="min-w-0 flex-1 text-sm font-medium text-ink">Mnemoniqa</span>
        <button
          type="button"
          onClick={onHelpClick}
          title="Page help"
          aria-label="Open page help"
          className="flex h-6 w-6 items-center justify-center rounded-md border border-border2 bg-bg text-[13px] font-semibold text-muted hover:bg-bg2 hover:text-ink"
        >
          ?
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-3 text-[13px]">
        <Link
          href="/"
          className={clsx(
            "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            homeActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Overview
        </Link>
        <Link
          href="/instances"
          className={clsx(
            "mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            instancesActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Instances
          <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-accent-bg px-1.5 text-[10px] font-semibold text-accent">
            {instanceCount}
          </span>
        </Link>
        <Link
          href="/agents"
          className={clsx(
            "mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            agentsActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Agents
          <span
            className={clsx(
              "ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-semibold",
              agentsActive ? "bg-accent-bg text-accent" : "bg-bg2 text-muted",
            )}
          >
            {agentCount}
          </span>
        </Link>
        <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Data</div>
        <Link
          href="/files"
          className={clsx(
            "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            filesActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Files
          <span className="ml-auto rounded-[10px] bg-accent-bg px-1.5 py-0.5 text-[10px] font-medium text-accent">
            {storedFilesCount ?? "—"}
          </span>
        </Link>
        <Link
          href="/tasks"
          className={clsx(
            "mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            tasksActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Tasks
        </Link>
        <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Developer</div>
        <Link
          href="/api-keys"
          className={clsx(
            "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            apiKeysActive && "bg-bg2 font-medium text-ink",
          )}
        >
          API keys
        </Link>
        <Link
          href="/docs"
          className={clsx(
            "mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            docsActive && "bg-bg2 font-medium text-ink",
          )}
        >
          API docs
        </Link>
        <Link
          href="/mcp-connect"
          className={clsx(
            "mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            mcpConnectActive && "bg-bg2 font-medium text-ink",
          )}
        >
          MCP Connect
        </Link>
        <Link
          href="/webhooks"
          className={clsx(
            "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            webhooksActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Webhooks
        </Link>
        <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Account</div>
        <Link
          href="/billing"
          className={clsx(
            "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            billingActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Billing
        </Link>
        {isSuperadmin ? (
          <>
            <Link
              href="/?welcome_preview=1"
              className="mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink"
            >
              Welcome preview
              <span className="ml-auto rounded bg-accent-bg px-1.5 py-0.5 text-[9px] font-semibold text-accent">you</span>
            </Link>
            <Link
              href="/superadmin"
              className={clsx(
                "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
                (pathname === "/superadmin" || pathname.startsWith("/superadmin/")) && "bg-bg2 font-medium text-ink",
              )}
            >
              Superadmin
              <span className="ml-auto rounded bg-error-bg px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-error">
                admin
              </span>
            </Link>
          </>
        ) : null}
        <Link
          href="/settings/llm"
          className={clsx(
            "flex cursor-pointer items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            llmSettingsActive && "bg-bg2 font-medium text-ink",
          )}
        >
          LLM settings
        </Link>
      </nav>
      <div className="border-t border-border px-4 pb-4 pt-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-bg text-[11px] font-medium text-accent">
            {initialsFromEmail(userEmail)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-medium text-ink">{(userEmail || "").split("@")[0] || "—"}</div>
            <div className="truncate text-[11px] text-subtle">{planLabel}</div>
          </div>
        </div>
        {onLogout ? (
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 w-full text-left text-[11px] text-subtle hover:text-ink"
          >
            Sign out
          </button>
        ) : null}
      </div>
    </aside>
  );
}
