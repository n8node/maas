"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";

import { billingMeRequest, isOrganizationMemoryWorkspace, listAgents, listInstances, organizationIncomingInvitations, organizationsList, storedFilesOverviewRequest, type OrganizationDTO } from "@/lib/api";
import { listUserSupportTickets, type SupportTicketDTO } from "@/lib/support-api";
import { getToken } from "@/lib/token";

const logoIcon = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <circle cx="4" cy="8" r="2" fill="white" opacity="0.9" />
    <circle cx="12" cy="4" r="1.5" fill="white" opacity="0.6" />
    <circle cx="12" cy="12" r="1.5" fill="white" opacity="0.6" />
    <line x1="6" y1="8" x2="10.5" y2="4.5" stroke="white" strokeWidth="0.8" opacity="0.5" />
    <line x1="6" y1="8" x2="10.5" y2="11.5" stroke="white" strokeWidth="0.8" opacity="0.5" />
  </svg>
);

const SUPPORT_READ_STORAGE_PREFIX = "support_ticket_read_v1:";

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
  tokensUsed?: number;
  tokensMax?: number;
  storageUsedBytes?: number;
  storageMaxBytes?: number;
  hidePersonalUsage?: boolean;
  supportTicket?: {
    title: string;
    subtitle: string;
    href: string;
  } | null;
  supportTicketCreateHref?: string;
  onLogout?: () => void;
};

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${m.toFixed(m >= 10 ? 0 : 1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return `${k.toFixed(k >= 10 ? 0 : 1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(value));
}

function formatStorage(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(1).replace(/\.0$/, "")} GB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(1).replace(/\.0$/, "")} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatRelativeTime(input: string): string {
  const ts = new Date(input).getTime();
  if (!Number.isFinite(ts)) return "just now";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} d ago`;
}

function supportReadStorageKey(userEmail: string): string {
  return `${SUPPORT_READ_STORAGE_PREFIX}${(userEmail || "").toLowerCase()}`;
}

function readSupportSeenMap(userEmail: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(supportReadStorageKey(userEmail));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function DashboardSidebar({
  userEmail,
  planLabel,
  instanceCount = 0,
  agentCount = 0,
  storedFilesCount = null,
  isSuperadmin,
  tokensUsed,
  tokensMax,
  storageUsedBytes,
  storageMaxBytes,
  hidePersonalUsage = false,
  supportTicket = null,
  supportTicketCreateHref = "/support/tickets/new",
  onLogout,
}: Props) {
  const pathname = usePathname();
  const organizationWorkspaceActive = isOrganizationMemoryWorkspace() || (pathname.startsWith("/organizations/") && pathname !== "/organizations/invitations" && pathname !== "/organizations/accept");
  const homeActive = pathname === "/";
  const organizationPathMatch = pathname.match(/^\/organizations\/([^/]+)/);
  const organizationInstancesPath = organizationPathMatch ? `/organizations/${organizationPathMatch[1]}/instances` : null;
  const instancesActive = pathname === "/instances" || pathname.startsWith("/instances/") ||
    (organizationInstancesPath != null && (pathname === organizationInstancesPath || pathname.startsWith(`${organizationInstancesPath}/`)));
  const organizationAgentsPath = organizationPathMatch ? `/organizations/${organizationPathMatch[1]}/agents` : null;
  const agentsActive = pathname === "/agents" || pathname.startsWith("/agents/") ||
    (organizationAgentsPath != null && (pathname === organizationAgentsPath || pathname.startsWith(`${organizationAgentsPath}/`)));
  const organizationFilesPath = organizationPathMatch ? `/organizations/${organizationPathMatch[1]}/files` : null;
  const filesActive = pathname === "/files" || pathname.startsWith("/files/") ||
    (organizationFilesPath != null && (pathname === organizationFilesPath || pathname.startsWith(`${organizationFilesPath}/`)));
  const organizationTasksPath = organizationPathMatch ? `/organizations/${organizationPathMatch[1]}/tasks` : null;
  const tasksActive = pathname === "/tasks" || pathname.startsWith("/tasks/") || (organizationTasksPath != null && pathname === organizationTasksPath);
  const organizationWebhooksPath = organizationPathMatch ? `/organizations/${organizationPathMatch[1]}/webhooks` : null;
  const webhooksActive = pathname === "/webhooks" || pathname.startsWith("/webhooks/") || (organizationWebhooksPath != null && pathname === organizationWebhooksPath);
  const apiKeysActive = pathname === "/api-keys" || Boolean(organizationPathMatch && pathname === `/organizations/${organizationPathMatch[1]}/api-keys`);
  const docsActive = pathname === "/docs" || pathname.startsWith("/docs/");
  const mcpConnectActive = pathname === "/mcp-connect" || pathname.startsWith("/mcp-connect/") || Boolean(organizationPathMatch && pathname === `/organizations/${organizationPathMatch[1]}/mcp-connect`);
  const llmSettingsActive = pathname === "/settings/llm";
  const [usageFallback, setUsageFallback] = useState<{
    tokensUsed: number;
    tokensMax: number;
    storageUsedBytes: number;
    storageMaxBytes: number;
  } | null>(null);
  const [autoSupportTicket, setAutoSupportTicket] = useState<{
    title: string;
    subtitle: string;
    href: string;
  } | null>(null);
  const [workspaceFilesCount, setWorkspaceFilesCount] = useState<number | null>(null);
  const [organizations, setOrganizations] = useState<OrganizationDTO[]>([]);
  const [workspaceCounts, setWorkspaceCounts] = useState<{ organizationID: string; instances: number; agents: number } | null>(null);
  const [pendingInvitations, setPendingInvitations] = useState(0);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    const orgID = pathname.match(/^\/organizations\/([^/]+)/)?.[1];
    const org = orgID ? organizations.find((item) => item.id === orgID) : null;
    const inOrganization = Boolean(orgID);
    if (inOrganization && org?.role === "member") {
      setUsageFallback(null);
      return;
    }
    if (!inOrganization && hidePersonalUsage) {
      setUsageFallback(null);
      return;
    }
    if (!inOrganization && tokensUsed != null && tokensMax != null && storageUsedBytes != null && storageMaxBytes != null) {
      return;
    }
    let canceled = false;
    billingMeRequest(token)
      .then((bill) => {
        if (canceled) return;
        const maxTokens = Number(bill.plan?.monthly_tokens ?? 0);
        const remaining = Number(bill.tokens_remaining ?? 0);
        const usedTokens = maxTokens > 0 ? Math.max(0, maxTokens - remaining) : 0;
        const maxStorage =
          typeof bill.storage_limit_bytes === "number" && bill.storage_limit_bytes > 0
            ? bill.storage_limit_bytes
            : Number(bill.plan?.max_storage_mb ?? 0) * 1024 * 1024;
        setUsageFallback({
          tokensUsed: usedTokens,
          tokensMax: maxTokens,
          storageUsedBytes: Number(bill.storage_used_bytes ?? 0),
          storageMaxBytes: Number.isFinite(maxStorage) ? maxStorage : 0,
        });
      })
      .catch(() => {
        if (!canceled) setUsageFallback(null);
      });
    return () => {
      canceled = true;
    };
  }, [tokensUsed, tokensMax, storageUsedBytes, storageMaxBytes, hidePersonalUsage, pathname, organizations]);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setAutoSupportTicket(null);
      return;
    }
    let canceled = false;
    const apiBase = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

    const pickLatestUnreadAdminReply = (rows: SupportTicketDTO[]) => {
      const seenMap = readSupportSeenMap(userEmail);
      return rows.find((row) => {
        if (row.last_message_sender_type !== "admin") return false;
        const seenAt = seenMap[String(row.id)];
        if (!seenAt) return true;
        return new Date(row.last_message_at).getTime() > new Date(seenAt).getTime();
      });
    };
    const refreshSupportTicket = async () => {
      try {
        const rows = await listUserSupportTickets(token, { limit: 50 });
        if (canceled) return;
        const latestReply = pickLatestUnreadAdminReply(rows);
        if (!latestReply) {
          setAutoSupportTicket(null);
          return;
        }
        setAutoSupportTicket({
          title: "Support replied",
          subtitle: `Ticket #${latestReply.id} · ${formatRelativeTime(latestReply.last_message_at)}`,
          href: `/support/tickets/new?ticket=${latestReply.id}`,
        });
      } catch {
        if (!canceled) setAutoSupportTicket(null);
      }
    };

    void refreshSupportTicket();
    const es = new EventSource(`${apiBase}/support/tickets/stream?access_token=${encodeURIComponent(token)}`);
    es.addEventListener("support.ticket", () => {
      void refreshSupportTicket();
    });
    const onRead = () => {
      void refreshSupportTicket();
    };
    window.addEventListener("support-ticket-read", onRead);
    window.addEventListener("storage", onRead);

    return () => {
      canceled = true;
      es.close();
      window.removeEventListener("support-ticket-read", onRead);
      window.removeEventListener("storage", onRead);
    };
  }, [pathname, userEmail]);

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    let canceled = false;
    Promise.all([organizationsList(token), organizationIncomingInvitations(token).catch(() => [])])
      .then(([access, invites]) => {
        if (!canceled) { setOrganizations(access.organizations); setPendingInvitations(invites.filter((invite) => invite.status === "pending").length); }
      })
      .catch(() => { if (!canceled) { setOrganizations([]); setPendingInvitations(0); } });
    return () => {
      canceled = true;
    };
  }, []);

  const activeOrganization = organizations.find((organization) => pathname.startsWith(`/organizations/${organization.id}`)) ?? null;
  const organizationID = pathname.match(/^\/organizations\/([^/]+)/)?.[1];
  const organizationRouteID = organizationID === "invitations" || organizationID === "accept" ? null : organizationID ?? null;
  const activeWorkspaceBillingHref = organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/billing` : "/billing";
  const billingActive = pathname === "/billing" || (organizationWorkspaceActive && pathname === activeWorkspaceBillingHref);

  useEffect(() => {
    const token = getToken();
    if (!token || !organizationRouteID) return;
    let canceled = false;
    void Promise.all([listInstances(token).catch(() => []), listAgents(token).catch(() => [])])
      .then(([instances, agents]) => {
        if (canceled) return;
        setWorkspaceCounts({
          organizationID: organizationRouteID,
          instances: Array.isArray(instances) ? instances.length : 0,
          agents: Array.isArray(agents) ? agents.length : 0,
        });
      });
    return () => {
      canceled = true;
    };
  }, [organizationRouteID]);

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    let canceled = false;
    storedFilesOverviewRequest(token)
      .then((overview) => { if (!canceled) setWorkspaceFilesCount(Number(overview.total_files ?? 0)); })
      .catch(() => {
        if (canceled) return;
        billingMeRequest(token)
          .then((billing) => {
            if (!canceled) setWorkspaceFilesCount(Number(billing.storage_files ?? 0));
          })
          .catch(() => { if (!canceled) setWorkspaceFilesCount(null); });
      });
    return () => { canceled = true; };
  }, [organizationRouteID, pathname]);

  const visibleInstanceCount = organizationRouteID && workspaceCounts?.organizationID === organizationRouteID
    ? workspaceCounts.instances
    : instanceCount;
  const visibleAgentCount = organizationRouteID && workspaceCounts?.organizationID === organizationRouteID
    ? workspaceCounts.agents
    : agentCount;

  const organizationUsageVisible = organizationWorkspaceActive && activeOrganization?.role !== "member";
  const effectiveTokensUsed = organizationWorkspaceActive ? usageFallback?.tokensUsed ?? 0 : tokensUsed ?? usageFallback?.tokensUsed ?? 0;
  const effectiveTokensMax = organizationWorkspaceActive ? usageFallback?.tokensMax ?? 0 : tokensMax ?? usageFallback?.tokensMax ?? 0;
  const effectiveStorageUsed = organizationWorkspaceActive ? usageFallback?.storageUsedBytes ?? 0 : storageUsedBytes ?? usageFallback?.storageUsedBytes ?? 0;
  const effectiveStorageMax = organizationWorkspaceActive ? usageFallback?.storageMaxBytes ?? 0 : storageMaxBytes ?? usageFallback?.storageMaxBytes ?? 0;

  const tokensPct = useMemo(() => {
    if (!effectiveTokensMax) return 0;
    return clampPct((effectiveTokensUsed / effectiveTokensMax) * 100);
  }, [effectiveTokensMax, effectiveTokensUsed]);
  const storagePct = useMemo(() => {
    if (!effectiveStorageMax) return 0;
    return clampPct((effectiveStorageUsed / effectiveStorageMax) * 100);
  }, [effectiveStorageMax, effectiveStorageUsed]);
  const tokenBarClass = tokensPct >= 90 ? "bg-error" : tokensPct >= 75 ? "bg-[#ba7517]" : "bg-accent";
  const storageBarClass = storagePct >= 90 ? "bg-error" : storagePct >= 75 ? "bg-[#ba7517]" : "bg-[#639922]";
  const effectivePlanLabel = organizationWorkspaceActive ? `${activeOrganization?.plan_name || planLabel}` : planLabel;
  const planTagClass = /\b(pro|business)\b/i.test(effectivePlanLabel)
    ? "border border-[#b5d4f4] bg-[#e6f1fb] text-[#185fa5]"
    : "border border-border2 bg-bg2 text-muted";
  const showUsage = organizationWorkspaceActive ? organizationUsageVisible : !hidePersonalUsage && (effectiveTokensMax > 0 || effectiveStorageMax > 0);
  const effectiveSupportTicket = autoSupportTicket ?? supportTicket;
  const organizationUnavailableClass = "flex cursor-not-allowed items-center gap-2 rounded-md px-3 py-[7px] text-muted/60";
  const organizationUnavailableTitle = "Not available in organization workspaces: this resource type is not connected yet.";

  return (
    <>
    <button type="button" aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen((open) => !open)} className="fixed left-3 top-3 z-50 hidden rounded-md border border-border bg-bg px-2.5 py-2 text-sm text-ink shadow-sm max-[700px]:block">{mobileMenuOpen ? "×" : "☰"}</button>
    {mobileMenuOpen ? <button type="button" aria-label="Close navigation menu" onClick={() => setMobileMenuOpen(false)} className="fixed inset-0 z-10 bg-black/30 min-[701px]:hidden" /> : null}
    <aside className={clsx("fixed left-0 top-0 z-20 flex h-screen w-[220px] shrink-0 flex-col border-r border-border bg-bg transition-transform", mobileMenuOpen ? "max-[700px]:translate-x-0" : "max-[700px]:-translate-x-full")}>
      <div className="flex items-center gap-2 border-b border-border px-5 pb-4 pt-5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink">{logoIcon}</div>
        <span className="text-sm font-medium text-ink">Mnemoniqa</span>
      </div>
      <div className="relative px-2 pt-3">
        <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Workspace</p>
        <button type="button" aria-expanded={workspaceMenuOpen} onClick={() => setWorkspaceMenuOpen((open) => !open)} className="flex w-full items-center gap-2 rounded-md border border-border px-2.5 py-2 text-left hover:bg-bg2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent-bg text-[10px] font-semibold text-accent">{activeOrganization ? activeOrganization.name.slice(0, 2).toUpperCase() : initialsFromEmail(userEmail || "?")}</span>
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{activeOrganization?.name ?? "Personal workspace"}</span>
          <span aria-hidden className="text-subtle">⌄</span>
        </button>
        {workspaceMenuOpen ? <div className="absolute left-2 right-2 top-full z-30 mt-1 rounded-lg border border-border bg-bg p-1 shadow-xl">
          <Link href="/" onClick={() => setWorkspaceMenuOpen(false)} className="block rounded-md px-3 py-2 text-xs text-ink no-underline hover:bg-bg2">Personal workspace</Link>
          {organizations.map((organization) => <Link key={organization.id} href={`/organizations/${organization.id}/overview`} onClick={() => setWorkspaceMenuOpen(false)} className="block truncate rounded-md px-3 py-2 text-xs text-ink no-underline hover:bg-bg2">{organization.name} <span className="text-subtle">· {organization.role}</span></Link>)}
          <Link href="/organizations" onClick={() => setWorkspaceMenuOpen(false)} className="block rounded-md border-t border-border px-3 py-2 text-xs text-accent no-underline hover:bg-bg2">All organizations</Link>
        </div> : null}
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-3 text-[13px]">
        <Link
          href={activeOrganization ? `/organizations/${activeOrganization.id}/overview` : "/"}
          className={clsx(
            "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            organizationWorkspaceActive ? pathname === `/organizations/${activeOrganization?.id}/overview` && "bg-bg2 font-medium text-ink" : homeActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Overview
        </Link>
        <Link
          href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/instances` : "/instances"}
          className={clsx("mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", instancesActive && "bg-bg2 font-medium text-ink")}
        >Instances<span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-accent-bg px-1.5 text-[10px] font-semibold text-accent">{visibleInstanceCount}</span></Link>
        <Link
          href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/agents` : "/agents"}
          className={clsx("mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", agentsActive && "bg-bg2 font-medium text-ink")}
        >
          Agents
          <span className={clsx("ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-semibold", agentsActive ? "bg-accent-bg text-accent" : "bg-bg2 text-muted")}>{visibleAgentCount}</span>
        </Link>
        <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Data</div>
        <Link href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/files` : "/files"} className={clsx("flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", filesActive && "bg-bg2 font-medium text-ink")}>Files<span className="ml-auto rounded-[10px] bg-accent-bg px-1.5 py-0.5 text-[10px] font-medium text-accent">{workspaceFilesCount ?? storedFilesCount ?? "—"}</span></Link>
        <Link href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/tasks` : "/tasks"} className={clsx("mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", tasksActive && "bg-bg2 font-medium text-ink")}>Tasks</Link>
        {organizationWorkspaceActive ? <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Organization</div> : null}
        {organizationWorkspaceActive && activeOrganization ? <>
          <Link href={`/organizations/${activeOrganization.id}/members`} className={clsx("flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", pathname.includes("/members") && "bg-bg2 font-medium text-ink")}>Members</Link>
          <Link href={`/organizations/${activeOrganization.id}/settings`} className={clsx("mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", pathname.includes("/settings") && "bg-bg2 font-medium text-ink")}>Organization settings</Link>
        </> : null}
        <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Developer</div>
        <Link
          href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/api-keys` : "/api-keys"}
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
          href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/mcp-connect` : "/mcp-connect"}
          className={clsx(
            "mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            mcpConnectActive && "bg-bg2 font-medium text-ink",
          )}
        >
          MCP Connect
        </Link>
        {organizationWorkspaceActive && activeOrganization?.role === "member" ? (
          <span title="Organization webhooks are managed by owners and admins." className={organizationUnavailableClass}>
            Webhooks<span className="ml-auto text-[10px] text-subtle">Admin only</span>
          </span>
        ) : (
          <Link
            href={organizationWorkspaceActive && organizationWebhooksPath ? organizationWebhooksPath : "/webhooks"}
            className={clsx(
              "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
              webhooksActive && "bg-bg2 font-medium text-ink",
            )}
          >
            Webhooks
          </Link>
        )}
        <div className="px-3 pb-1 pt-3 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Account</div>
        <Link href="/organizations" className={clsx("flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", pathname === "/organizations" && "bg-bg2 font-medium text-ink")}>Organizations</Link>
        <Link href="/organizations/invitations" className={clsx("mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink", pathname === "/organizations/invitations" && "bg-bg2 font-medium text-ink")}>Invitations{pendingInvitations > 0 ? <span className="ml-auto rounded-full bg-[#f5f0df] px-1.5 py-0.5 text-[10px] font-semibold text-[#8b742f]">{pendingInvitations}</span> : null}</Link>
        {organizationWorkspaceActive ? <span title="Email verification is an account setting." className={`${organizationUnavailableClass} mt-1`}>Email verification<span className="ml-auto text-[10px] text-subtle">Personal</span></span> : <Link href="/settings/email" className={clsx("mt-1 flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2", pathname === "/settings/email" && "bg-bg2 font-medium text-ink")}>Email verification</Link>}
        {organizationWorkspaceActive && activeOrganization?.role === "member" ? <span title="Organization finance is visible to organization owners and admins." className={organizationUnavailableClass}>Billing<span className="ml-auto text-[10px] text-subtle">Admin only</span></span> : <Link
          href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/billing` : "/billing"}
          className={clsx(
            "flex items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
            billingActive && "bg-bg2 font-medium text-ink",
          )}
        >
          Billing
        </Link>}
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
        {!organizationWorkspaceActive ? (
          <Link
            href="/settings/llm"
            className={clsx(
              "flex cursor-pointer items-center gap-2 rounded-md px-3 py-[7px] text-muted no-underline hover:bg-bg2 hover:text-ink",
              llmSettingsActive && "bg-bg2 font-medium text-ink",
            )}
          >
            LLM settings
          </Link>
        ) : null}
      </nav>
      <div className="border-t border-border px-3 pb-3 pt-3">
        <div className="mb-2.5 flex items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-bg">
            {initialsFromEmail(userEmail || "?")}
          </div>
          <div className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{(userEmail || "").split("@")[0] || "—"}</div>
          <span className={clsx("rounded-full px-2 py-0.5 text-[10px] font-semibold", planTagClass)}>{effectivePlanLabel.replace(/\s+plan$/i, "")}</span>
        </div>

        {showUsage || organizationWorkspaceActive ? (
          <div className="space-y-2">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-subtle">{organizationWorkspaceActive ? "Organization tokens" : "Tokens"}</span>
                <span className={clsx("font-medium", tokensPct >= 90 ? "text-error" : tokensPct >= 75 ? "text-[#ba7517]" : "text-muted")}>
                  {formatCompact(effectiveTokensUsed)} / {formatCompact(effectiveTokensMax)}
                </span>
              </div>
              <div className="h-[3px] w-full overflow-hidden rounded bg-bg2">
                <div className={clsx("h-full rounded transition-all", tokenBarClass)} style={{ width: `${tokensPct}%` }} />
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-subtle">{organizationWorkspaceActive ? "Organization storage" : "Storage"}</span>
                <span className={clsx("font-medium", storagePct >= 90 ? "text-error" : storagePct >= 75 ? "text-[#ba7517]" : "text-muted")}>
                  {formatStorage(effectiveStorageUsed)} / {formatStorage(effectiveStorageMax)}
                </span>
              </div>
              <div className="h-[3px] w-full overflow-hidden rounded bg-bg2">
                <div className={clsx("h-full rounded transition-all", storageBarClass)} style={{ width: `${storagePct}%` }} />
              </div>
            </div>
          </div>
        ) : null}

        {!organizationWorkspaceActive && effectiveSupportTicket ? (
          <Link
            href={effectiveSupportTicket.href}
            className="mt-2.5 block rounded-[10px] border border-[#e8d9b3] bg-[#f6f0df] px-2.5 py-2 text-[11px] no-underline hover:bg-[#f3ead2]"
          >
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ba7517]" />
              <span className="min-w-0 flex-1 truncate font-semibold text-[#6d4a1f]">{effectiveSupportTicket.title}</span>
              <span aria-hidden className="text-[#9f7a3b]">›</span>
            </span>
            <span className="mt-1 block truncate pl-3.5 text-[10px] text-[#9f7a3b]">{effectiveSupportTicket.subtitle}</span>
          </Link>
        ) : !organizationWorkspaceActive ? (
          <Link
            href={supportTicketCreateHref}
            className="mt-2.5 flex items-center justify-center rounded-md border border-border2 bg-bg2 px-2.5 py-2 text-[11px] font-medium text-muted no-underline hover:border-border hover:text-ink"
          >
            Create support ticket
          </Link>
        ) : null}

        <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2">
          {onLogout ? (
            <button
              type="button"
              onClick={onLogout}
              className="text-[11px] text-subtle transition-colors hover:text-ink"
            >
              Sign out
            </button>
          ) : (
            <span />
          )}
          {(!organizationWorkspaceActive || activeOrganization?.role !== "member") ? <Link href={organizationWorkspaceActive && activeOrganization ? `/organizations/${activeOrganization.id}/billing` : "/billing"} title={organizationWorkspaceActive ? "View organization billing." : undefined} className="rounded-full border border-[#b5d4f4] bg-[#e6f1fb] px-2 py-0.5 text-[10px] font-semibold text-[#185fa5] no-underline hover:bg-[#d9ecff]">Billing</Link> : null}
        </div>
      </div>
    </aside>
    </>
  );
}
