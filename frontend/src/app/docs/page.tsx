"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { HelpCircle } from "lucide-react";

import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, listAgents, listInstances, meRequest, resolvePageHelp, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function DocsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const token = getToken() ?? "";

  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }

    meRequest(token)
      .then(setUser)
      .catch(() => {
        clearToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!token || !user) return;
    Promise.all([
      billingMeRequest(token).catch(() => null),
      listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
    ]).then(([bill, instances, agents]) => {
      if (bill?.plan) setPlanLabel(`${bill.plan.name} plan`);
      setInstanceCount(Array.isArray(instances) ? instances.length : 0);
      setAgentCount(Array.isArray(agents) ? agents.length : 0);
    });
  }, [token, user]);

  useEffect(() => {
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (!token || !pathname) return;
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

  function logout() {
    clearToken();
    setUser(null);
    router.refresh();
  }

  if (loading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={logout}
      />

      <div className="min-h-screen">
        <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
          <span className="text-[15px] font-medium text-ink">API documentation</span>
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
            <a
              href="/api/docs/index.html"
              target="_blank"
              rel="noreferrer"
              className="text-[12px] font-medium text-accent hover:underline"
            >
              Open Swagger UI
            </a>
          </div>
        </header>

        <div className="max-w-5xl space-y-5 px-7 py-7">
          <p className="text-[13px] text-muted">
            Use this section as the entry point for integration docs. Interactive endpoint reference is available in Swagger,
            and product-specific guides are linked below.
          </p>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <a
              href="/api/docs/index.html"
              target="_blank"
              rel="noreferrer"
              className="rounded-xl border border-border bg-bg p-4 no-underline transition hover:border-border2"
            >
              <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">Reference</div>
              <h2 className="mt-1 text-[15px] font-medium text-ink">Swagger UI</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-subtle">
                Full OpenAPI spec for backend endpoints with request/response schemas and live try-out.
              </p>
            </a>

            <Link
              href="/docs/agents-context"
              className="rounded-xl border border-border bg-bg p-4 no-underline transition hover:border-border2"
            >
              <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">Guide</div>
              <h2 className="mt-1 text-[15px] font-medium text-ink">Agent context and snapshots</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-subtle">
                How to use context endpoints and snapshot lifecycle when you build your own prompt pipeline.
              </p>
            </Link>

            <Link
              href="/api-keys"
              className="rounded-xl border border-border bg-bg p-4 no-underline transition hover:border-border2"
            >
              <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">Auth</div>
              <h2 className="mt-1 text-[15px] font-medium text-ink">API keys</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-subtle">
                Use X-API-Key for personal or organization keys. Organization keys are scoped to their owner workspace and can be managed from the organization API keys page.
              </p>
            </Link>

            <Link
              href="/mcp-connect"
              className="rounded-xl border border-border bg-bg p-4 no-underline transition hover:border-border2"
            >
              <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">MCP</div>
              <h2 className="mt-1 text-[15px] font-medium text-ink">MCP Connect</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-subtle">
                Client setup snippets, endpoint URLs, active connections, and call logs for MCP integrations.
              </p>
            </Link>
          </div>
        </div>
      </div>
      <PageHelpDrawer open={helpOpen} path={pathname ?? "/docs"} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
