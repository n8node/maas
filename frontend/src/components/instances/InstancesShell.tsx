"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { HelpCircle } from "lucide-react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { ImpersonationBar } from "@/components/dashboard/ImpersonationBar";
import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { billingMeRequest, getLastMemoryWorkspace, isOrganizationMemoryWorkspace, listAgents, listInstances, resolvePageHelp, storedFilesOverviewRequest, type MeUser } from "@/lib/api";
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
  const [organizationWorkspace, setOrganizationWorkspace] = useState(isOrganizationMemoryWorkspace);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  useEffect(() => {
    if (!token) return;
    const organizationPath = isOrganizationMemoryWorkspace();
    const listPromise = listInstances(token).catch(() => []);
    const agentsPromise = organizationPath ? Promise.resolve([]) : listAgents(token).catch(() => []);
    Promise.all([listPromise, agentsPromise]).then(([list, agents]) => {
      setInstanceCount(Array.isArray(list) ? list.length : 0);
      setAgentCount(Array.isArray(agents) ? agents.length : 0);
      const workspace = getLastMemoryWorkspace();
      const isOrganization = organizationPath || workspace?.type === "organization";
      setOrganizationWorkspace(isOrganization);
      if (isOrganization) setPlanLabel(workspace?.plan_name ? `${workspace.plan_name} plan` : "Organization plan");
    });
  }, [token, pathname]);

  useEffect(() => {
    if (isOrganizationMemoryWorkspace() || organizationWorkspace) {
      setStoredFilesCount(null);
      return;
    }
    if (!token) return;
        storedFilesOverviewRequest(token)
      .then((o) => setStoredFilesCount(typeof o.total_files === "number" ? o.total_files : null))
      .catch(() => setStoredFilesCount(null));
  }, [token, pathname, organizationWorkspace]);

  useEffect(() => {
    if (!token || isOrganizationMemoryWorkspace() || organizationWorkspace) return;
    billingMeRequest(token)
      .then((b) => setPlanLabel(b.plan ? `${b.plan.name} plan` : "Free plan"))
      .catch(() => setPlanLabel("Free plan"));
  }, [organizationWorkspace, token]);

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
        hidePersonalUsage={organizationWorkspace}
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
