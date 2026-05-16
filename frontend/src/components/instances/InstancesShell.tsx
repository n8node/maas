"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { ImpersonationBar } from "@/components/dashboard/ImpersonationBar";
import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { billingMeRequest, listAgents, listInstances, storedFilesOverviewRequest, type MeUser } from "@/lib/api";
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
    const open = () => setHelpOpen(true);
    window.addEventListener("mnq:open-help", open as EventListener);
    return () => window.removeEventListener("mnq:open-help", open as EventListener);
  }, []);

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email ?? ""}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        storedFilesCount={storedFilesCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={onLogout}
      />
      <div className="flex min-h-screen flex-col">
        <ImpersonationBar />
        {!omitHeader ? (
          <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
            <div className="text-[15px] font-medium text-ink">{title}</div>
            {headerRight ? <div className="flex items-center gap-2">{headerRight}</div> : null}
          </header>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
      <PageHelpDrawer open={helpOpen} path={pathname} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
