"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { HelpCircle } from "lucide-react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { ImpersonationBar } from "@/components/dashboard/ImpersonationBar";
import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { billingMeRequest, listAgents, listInstances, resolvePageHelp, storedFilesOverviewRequest, type MeUser } from "@/lib/api";
import { listUserSupportTickets } from "@/lib/support-api";
import { getToken } from "@/lib/token";

type Props = {
  user: MeUser;
  onLogout?: () => void;
  title: React.ReactNode;
  headerRight?: React.ReactNode;
  /** Hide the default top bar so the page can render its own header (e.g. Wiki instance). */
  omitHeader?: boolean;
  children: React.ReactNode;
};

export function InstancesShell({ user, onLogout, title, headerRight, omitHeader, children }: Props) {
  const token = getToken() ?? "";
  const pathname = usePathname();
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [storedFilesCount, setStoredFilesCount] = useState<number | null>(null);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);
  const [supportReply, setSupportReply] = useState<{ title: string; subtitle: string; href: string } | null>(null);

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

  useEffect(() => {
    if (!token) return;
    Promise.all([
      listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
    ]).then(([list, agents]) => {
      setInstanceCount(Array.isArray(list) ? list.length : 0);
      setAgentCount(Array.isArray(agents) ? agents.length : 0);
    });
  }, [token, pathname]);

  useEffect(() => {
    if (!token) return;
    let canceled = false;
    const refreshSupportReply = async () => {
      try {
        const rows = await listUserSupportTickets(token, { limit: 50 });
        if (canceled) return;
        const latestReply = rows.find((row) => row.last_message_sender_type === "admin");
        if (!latestReply) {
          setSupportReply(null);
          return;
        }
        setSupportReply({
          title: "Support replied",
          subtitle: `Ticket #${latestReply.id} · ${formatRelativeTime(latestReply.last_message_at)}`,
          href: `/support/tickets/new?ticket=${latestReply.id}`,
        });
      } catch {
        if (!canceled) setSupportReply(null);
      }
    };

    void refreshSupportReply();

    const apiBase = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
    const es = new EventSource(
      `${apiBase}/support/tickets/stream?access_token=${encodeURIComponent(token)}`,
    );
    es.addEventListener("support.ticket", () => {
      void refreshSupportReply();
    });

    return () => {
      canceled = true;
      es.close();
    };
  }, [token, pathname]);

  useEffect(() => {
    if (!token) return;
    storedFilesOverviewRequest(token)
      .then((o) => setStoredFilesCount(typeof o.total_files === "number" ? o.total_files : null))
      .catch(() => setStoredFilesCount(null));
  }, [token, pathname]);

  useEffect(() => {
    if (!token) return;
    billingMeRequest(token)
      .then((b) => setPlanLabel(b.plan ? `${b.plan.name} plan` : "Free plan"))
      .catch(() => setPlanLabel("Free plan"));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let canceled = false;
    resolvePageHelp(token, pathname)
      .then((d) => {
        if (!canceled) setHasHelpForPage(d.found === true);
      })
      .catch(() => {
        if (!canceled) setHasHelpForPage(false);
      });
    return () => {
      canceled = true;
    };
  }, [token, pathname]);

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email ?? ""}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        storedFilesCount={storedFilesCount}
        isSuperadmin={user.role === "superadmin"}
        supportTicket={supportReply}
        onLogout={onLogout}
      />
      <div className="flex min-h-screen flex-col">
        <ImpersonationBar />
        {!omitHeader ? (
          <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
            <div className="text-[15px] font-medium text-ink">{title}</div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
              >
                <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                What is this?
                {hasHelpForPage ? <span className="h-2 w-2 rounded-full bg-[#639922]" aria-hidden /> : null}
              </button>
              {headerRight}
            </div>
          </header>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
      <PageHelpDrawer open={helpOpen} path={pathname} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
