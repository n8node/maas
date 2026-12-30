"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { HelpCircle } from "lucide-react";

import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import {
  billingMeRequest,
  getMCPConnectOverview,
  listAgents,
  listInstances,
  listMCPCallLogs,
  listMCPConnections,
  resolvePageHelp,
  listApiKeys,
  revokeMCPConnection,
  testMCPConnect,
  type AgentDTO,
  type MCPCallLogDTO,
  type MCPConnectOverviewDTO,
  type MCPConnectionDTO,
  type MemoryInstanceDTO,
  type MeUser,
  organizationGet,
  type OrganizationDTO,
} from "@/lib/api";
import { getToken } from "@/lib/token";

type Props = {
  user: MeUser;
  onLogout: () => void;
};

type TabID = "setup" | "tools" | "connections" | "logs";
type TargetType = "agent" | "instance";

type ClientID =
  | "cursor"
  | "claude"
  | "copilot"
  | "jetbrains"
  | "windsurf"
  | "vscode"
  | "n8n"
  | "make"
  | "zapier"
  | "crewai"
  | "autogen"
  | "llamaindex"
  | "vercelai"
  | "custom";

const CLIENT_GROUPS: Array<{ title: string; items: Array<{ id: ClientID; label: string; icon: string; transport: "http" | "sse" }> }> = [
  {
    title: "AI editors & IDEs",
    items: [
      { id: "cursor", label: "Cursor", icon: "⚡", transport: "http" },
      { id: "claude", label: "Claude Desktop", icon: "🤖", transport: "sse" },
      { id: "copilot", label: "GitHub Copilot", icon: "🐙", transport: "http" },
      { id: "jetbrains", label: "JetBrains AI", icon: "🧠", transport: "http" },
      { id: "windsurf", label: "Windsurf", icon: "🏄", transport: "sse" },
      { id: "vscode", label: "VS Code", icon: "🔵", transport: "http" },
    ],
  },
  {
    title: "Automation & no-code",
    items: [
      { id: "n8n", label: "n8n", icon: "🔀", transport: "sse" },
      { id: "make", label: "Make", icon: "🟣", transport: "http" },
      { id: "zapier", label: "Zapier", icon: "⚡", transport: "http" },
    ],
  },
  {
    title: "Agent frameworks & SDKs",
    items: [
      { id: "crewai", label: "CrewAI", icon: "🤝", transport: "sse" },
      { id: "autogen", label: "AutoGen", icon: "🪟", transport: "sse" },
      { id: "llamaindex", label: "LlamaIndex", icon: "🦙", transport: "sse" },
      { id: "vercelai", label: "Vercel AI SDK", icon: "▲", transport: "sse" },
      { id: "custom", label: "Custom / curl", icon: "⚙️", transport: "http" },
    ],
  },
];

function formatLogTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("en-GB", { hour12: false });
  } catch {
    return "—";
  }
}

function formatAgo(iso?: string): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diff = Math.max(0, Date.now() - t);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function clientSnippet(client: ClientID, ov: MCPConnectOverviewDTO | null): { note: string; code: string } {
  const http = ov?.http_url ?? "https://mnemoniqa.com/mcp/<key>/<target>";
  const sse = ov?.sse_url ?? `${http}/sse`;
  const authHeaders = `"headers": { "X-API-Key": "<your-api-key>" }`;
  const targetName = ov?.target_name ?? "Mnemoniqa target";
  switch (client) {
    case "cursor":
      return {
        note: "Cursor uses HTTP MCP transport. Replace the API key placeholder with your key.",
        code: `{
  "mcpServers": {
    "mnemoniqa": {
      "url": "${http}",
      "name": "Mnemoniqa · ${targetName}",
      ${authHeaders}
    }
  }
}`,
      };
    case "claude":
      return {
        note: "Claude Desktop's current native configuration uses local stdio servers and cannot directly configure this remote endpoint with a custom API-key header. Use an authenticated MCP relay/bridge; do not put the key in the URL.",
        code: `# Remote endpoint: ${sse}
# Required header: X-API-Key: <your-api-key>
# Configure these in an authenticated MCP relay/bridge supported by your Claude Desktop setup.`,
      };
    case "vscode":
    case "copilot":
      return {
        note: "Use the portable MCP server configuration format supported by VS Code/Copilot and add the API key header.",
        code: `{
  "mcpServers": {
    "mnemoniqa": {
      "type": "http",
      "url": "${http}",
      ${authHeaders}
    }
  }
}`,
      };
    case "jetbrains":
      return {
        note: "Add HTTP MCP server in JetBrains AI Assistant settings and configure this header.",
        code: `Name:      Mnemoniqa · ${targetName}
URL:       ${http}
Transport: HTTP
Header:    X-API-Key: <your-api-key>`,
      };
    case "windsurf":
      return {
        note: "Windsurf works best with SSE endpoint. Configure the API key header in server settings.",
        code: `{
  "mcpServers": {
    "mnemoniqa": {
      "serverUrl": "${sse}",
      "headers": { "X-API-Key": "<your-api-key>" },
      "disabled": false
    }
  }
}`,
      };
    case "n8n":
      return {
        note: "Use MCP Client node in n8n AI Agent workflow and set the API key as a header credential.",
        code: `Server URL: ${sse}
Transport:  SSE
Header:     X-API-Key: <your-api-key>`,
      };
    case "make":
    case "zapier":
      return {
      note: "This client doesn't provide a verified native MCP setup here. Use a supported MCP adapter that can send custom HTTP headers; don't send the API key in a URL.",
      code: `# Endpoint: ${http}
# Header: X-API-Key: <your-api-key>
# Configure these in an authenticated MCP adapter.`,
      };
    case "crewai":
      return {
        note: "Configure X-API-Key in the transport's HTTP headers; support depends on the CrewAI MCP adapter version.",
        code: `# Configure these values in your authenticated MCP transport:
# URL: ${sse}
# Header: X-API-Key: <your-api-key>`,
      };
    case "autogen":
      return {
        note: "AutoGen's built-in SSE params do not expose custom auth headers. Use the direct HTTP example or an authenticated transport adapter instead.",
        code: `# Built-in SseServerParams cannot set X-API-Key.
# Use a custom authenticated HTTP transport adapter for:
# ${sse}
# Header: X-API-Key: <your-api-key>`,
      };
    case "llamaindex":
      return {
        note: "BasicMCPClient's URL-only constructor does not configure auth headers. Use a configured MCP server transport that supports headers.",
        code: `# Configure X-API-Key: <your-api-key> in your MCP server transport.
# Server endpoint: ${sse}
# Do not put the API key in the URL.`,
      };
    case "vercelai":
      return {
        note: "Pass the API key as an HTTP header; older client configurations that relied on the URL prefix alone must be updated.",
        code: `const mcp = await createMCPClient({
  transport: {
    type: "sse",
    url: "${sse}",
    headers: { "X-API-Key": "<your-api-key>" }
  }
});`,
      };
    default:
      return {
        note: "Direct request example for clients that can send custom headers. This endpoint exposes the existing MCP Connect API, not a full JSON-RPC MCP handshake.",
        code: `curl -X POST "${http}" \\
  -H "X-API-Key: <your-api-key>" \\
  -H "Content-Type: application/json" \\
  -d '{"method":"tools/list"}'`,
      };
  }
}

export function MCPConnectPage({ user, onLogout }: Props) {
  const token = getToken() ?? "";
  const pathname = usePathname();
  const organizationID = pathname?.match(/^\/organizations\/([^/]+)/)?.[1] ?? "";
  const organizationWorkspace = Boolean(organizationID);
  const [organization, setOrganization] = useState<OrganizationDTO | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(!organizationWorkspace);

  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [agents, setAgents] = useState<AgentDTO[]>([]);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);

  const [tab, setTab] = useState<TabID>("setup");
  const [targetType, setTargetType] = useState<TargetType>("agent");
  const [targetID, setTargetID] = useState("");
  const [selectedClient, setSelectedClient] = useState<ClientID>("cursor");
  const [overview, setOverview] = useState<MCPConnectOverviewDTO | null>(null);
  const [connections, setConnections] = useState<MCPConnectionDTO[]>([]);
  const [logs, setLogs] = useState<MCPCallLogDTO[]>([]);
  const [toolFilter, setToolFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [statusText, setStatusText] = useState("Not yet verified");
  const [statusMeta, setStatusMeta] = useState("Click “Test connection” to verify the MCP endpoint");
  const [hasAPIKeys, setHasAPIKeys] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  const targets = useMemo(() => (targetType === "agent" ? agents : instances), [targetType, agents, instances]);
  const standardTools = useMemo(() => overview?.tools.filter((t) => t.kind === "standard") ?? [], [overview]);
  const selfEditTools = useMemo(() => overview?.tools.filter((t) => t.kind === "self_edit") ?? [], [overview]);

  const selectedClientMeta = useMemo(() => {
    for (const g of CLIENT_GROUPS) {
      const found = g.items.find((x) => x.id === selectedClient);
      if (found) return found;
    }
    return CLIENT_GROUPS[0].items[0];
  }, [selectedClient]);

  const loadSidebarMeta = useCallback(async () => {
    if (!token) return;
    const [inst, ag, personalBill, keys, org] = await Promise.all([
      listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
      organizationWorkspace ? Promise.resolve(null) : billingMeRequest(token).catch(() => null),
      listApiKeys(token, organizationWorkspace ? organizationID : undefined).catch(() => []),
      organizationWorkspace && organizationID ? organizationGet(token, organizationID).catch(() => null) : Promise.resolve(null),
    ]);
    setOrganization(org);
    setWorkspaceReady(true);
    const instRows = Array.isArray(inst) ? inst : [];
    const agRows = Array.isArray(ag) ? ag : [];
    setInstances(instRows);
    setAgents(agRows);
    setInstanceCount(instRows.length);
    setAgentCount(agRows.length);
    setHasAPIKeys((keys ?? []).length > 0);
    const plan = organizationWorkspace ? null : personalBill?.plan;
    setPlanLabel(plan ? `${plan.name} plan` : organizationWorkspace ? (org?.plan_name ? `${org.plan_name} plan` : "No active organization plan") : "Free plan");
    const nextTargetID = targetType === "agent" ? agRows[0]?.id : instRows[0]?.id;
    setTargetID((prev) => (targetType === "agent" ? agRows : instRows).some((row) => row.id === prev) ? prev : nextTargetID || "");
  }, [token, targetType, organizationWorkspace, organizationID]);

  const loadOverview = useCallback(async () => {
    if (!token || !targetID || !workspaceReady) return;
    const ov = await getMCPConnectOverview(token, targetType, targetID, organizationWorkspace ? organizationID : undefined);
    setOverview(ov);
  }, [token, targetID, targetType, organizationWorkspace, organizationID, workspaceReady]);

  const loadActivity = useCallback(async () => {
    if (!token || !targetID || !workspaceReady) return;
    const [connRows, logRows] = await Promise.all([
      listMCPConnections(token, targetType, targetID, organizationWorkspace ? organizationID : undefined),
      listMCPCallLogs(token, {
        targetType,
        targetID,
        tool: toolFilter !== "all" ? toolFilter : undefined,
        limit: 50,
        organizationID: organizationWorkspace ? organizationID : undefined,
      }),
    ]);
    setConnections(connRows);
    setLogs(logRows);
  }, [token, targetID, targetType, toolFilter, organizationWorkspace, organizationID, workspaceReady]);

  useEffect(() => {
    setWorkspaceReady(!organizationWorkspace);
    setTargetID("");
    setOverview(null);
    setConnections([]);
    setLogs([]);
    setError(null);
  }, [organizationID, organizationWorkspace]);

  useEffect(() => {
    void loadSidebarMeta().catch((e) => setError(e instanceof Error ? e.message : "Could not load page"));
  }, [loadSidebarMeta]);

  useEffect(() => {
    if (!targetID) return;
    void loadOverview().catch((e) => setError(e instanceof Error ? e.message : "Could not load MCP setup"));
  }, [loadOverview, targetID]);

  useEffect(() => {
    if (!targetID) return;
    void loadActivity().catch((e) => setError(e instanceof Error ? e.message : "Could not load MCP activity"));
  }, [loadActivity, targetID]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(t);
  }, [toast]);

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

  async function onTestConnection() {
    if (!token || !targetID) return;
    setBusy(true);
    setError(null);
    setStatusText("Testing…");
    setStatusMeta("Sending probe request to MCP endpoint…");
    try {
      const res = await testMCPConnect(token, {
        target_type: targetType,
        target_id: targetID,
        organization_id: organizationWorkspace ? organizationID : undefined,
        client_name: selectedClientMeta.label,
        transport: selectedClientMeta.transport,
      });
      setStatusText(res.status_text);
      setStatusMeta(`Last verified ${formatAgo(res.checked_at)} · latency ${res.latency_ms}ms`);
      setToast("Connection verified");
      await loadActivity();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Connection test failed";
      setError(msg);
      setStatusText("Connection failed");
      setStatusMeta(msg);
    } finally {
      setBusy(false);
    }
  }

  async function onRevokeConnection(id: string) {
    if (!token) return;
    if (!window.confirm("Revoke this MCP connection?")) return;
    setBusy(true);
    setError(null);
    try {
      await revokeMCPConnection(token, id, organizationWorkspace ? organizationID : undefined);
      setToast("Connection revoked");
      await loadActivity();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revoke");
    } finally {
      setBusy(false);
    }
  }

  function copyText(text: string, success = "Copied") {
    navigator.clipboard.writeText(text).then(() => setToast(success)).catch(() => setToast("Copy failed"));
  }

  const snippet = clientSnippet(selectedClient, overview);

  return (
    <div className="min-h-screen bg-[#f3f2ef] pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        hidePersonalUsage={organizationWorkspace}
        onLogout={onLogout}
      />

      <div className="min-h-screen">
        <div className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-[#e8e7e3] bg-white px-6">
          <div className="flex items-center gap-1.5 text-[12px] text-[#888780]">
            <span>Developer</span>
            <span style={{ color: "#d3d1c7" }}>›</span>
            {organizationWorkspace && organization ? <><Link href={`/organizations/${organization.id}/overview`} className="text-[#185fa5] hover:underline">{organization.name}</Link><span style={{ color: "#d3d1c7" }}>›</span></> : null}
            <span className="font-medium text-[#1a1a1a]">MCP Connect</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d3d1c7] bg-white px-3 py-1.5 text-[12px] font-medium text-[#1a1a1a] hover:bg-[#f8f8f7]"
            >
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              What is this?
              {hasHelpForPage ? <span className="h-2 w-2 rounded-full bg-[#639922]" aria-hidden /> : null}
            </button>
            <Link href="/docs" className="text-[11px] font-medium text-[#185fa5] hover:underline">
              API docs
            </Link>
            <a
              href="/api/docs/index.html"
              target="_blank"
              rel="noreferrer"
              className="text-[11px] font-medium text-[#185fa5] hover:underline"
            >
              Swagger UI
            </a>
            <span className="text-[11px] text-[#888780]">{organizationWorkspace ? "Organization workspace" : "Personal workspace"}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${overview?.mcp_available ? "bg-[#eaf3de] text-[#3b6d11]" : "bg-[#faeeda] text-[#854f0b]"}`}>● {overview?.mcp_available ? "Active" : "Plan required"}</span>
          </div>
        </div>

        <div className="border-b border-[#e8e7e3] bg-white px-7 pt-5">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-[20px] font-medium tracking-[-0.02em] text-[#1a1a1a]">MCP Connect</h1>
              <p className="mt-1 max-w-[620px] text-[13px] leading-[1.5] text-[#888780]">
                Connect your memory to Cursor, Claude Desktop, and MCP-compatible clients. This page now works with real backend endpoints for setup, verification, active sessions, and tool call logs.
              </p>
            </div>
            <button
              type="button"
              disabled={busy || !targetID}
              onClick={() => void onTestConnection()}
              className="h-[30px] rounded-md bg-[#1a1a1a] px-3.5 text-[12px] font-medium text-white disabled:opacity-60"
            >
              Test connection
            </button>
          </div>

          <div className="flex gap-0">
            {([
              ["setup", "Setup"],
              ["tools", "Tools reference"],
              ["connections", `Active connections ${connections.length ? `(${connections.length})` : ""}`],
              ["logs", "Call log"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`border-b-2 px-3.5 py-2.5 text-[12px] ${tab === id ? "border-[#1a1a1a] font-medium text-[#1a1a1a]" : "border-transparent text-[#5f5e5a] hover:text-[#1a1a1a]"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-7 py-6">
          {error ? <div className="mb-4 rounded-md border border-[#f09595] bg-[#fcebeb] px-3 py-2 text-[12px] text-[#a32d2d]">{error}</div> : null}
          {!hasAPIKeys ? (
            <div className="mb-4 rounded-md border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-[12px] text-[#92400e]">
              No API keys found. Create one in{" "}
              <Link href={organizationWorkspace && organizationID ? `/organizations/${organizationID}/api-keys` : "/api-keys"} className="underline">
                API keys
              </Link>{" "}
              to generate MCP URLs.
            </div>
          ) : null}

          {tab === "setup" ? (
            <>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">1 — Choose what to connect</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                    disabled={!agents.length}
                  onClick={() => {
                    setTargetType("agent");
                    setTargetID(agents[0]?.id ?? "");
                  }}
                  className={`rounded-xl border bg-white px-4 py-3 text-left ${targetType === "agent" ? "border-[#1a1a1a]" : "border-[#e8e7e3]"}`}
                >
                  <div className="text-[18px]">🤖</div>
                  <div className="mt-1 text-[13px] font-medium">Agent (unified memory)</div>
                  <div className="mt-0.5 text-[12px] text-[#888780]">Connect an Agent with all memory layers and MCP tools.</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTargetType("instance");
                    setTargetID(instances[0]?.id ?? "");
                  }}
                  className={`rounded-xl border bg-white px-4 py-3 text-left ${targetType === "instance" ? "border-[#1a1a1a]" : "border-[#e8e7e3]"}`}
                >
                  <div className="text-[18px]">📦</div>
                  <div className="mt-1 text-[13px] font-medium">Standalone instance</div>
                  <div className="mt-0.5 text-[12px] text-[#888780]">Connect a single memory instance (RAG, Wiki, Episodic, etc).</div>
                </button>
              </div>

              <div className="mt-3 flex items-center gap-2">
                <select
                  value={targetID}
                  onChange={(e) => setTargetID(e.target.value)}
                  className="h-9 flex-1 rounded-md border border-[#d3d1c7] bg-white px-3 text-[13px]"
                >
                  {(targets as Array<AgentDTO | MemoryInstanceDTO>).map((row) => (
                    <option key={row.id} value={row.id}>
                      {targetType === "agent" ? "🤖" : "📦"} {row.name} · {row.id}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-[#888780]">self-editing:</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${overview?.self_editing ? "bg-[#eaf3de] text-[#3b6d11]" : "bg-[#f8f8f7] text-[#888780]"}`}>
                  {overview?.self_editing ? "enabled" : "disabled"}
                </span>
              </div>

              <div className="mt-4 rounded-xl border border-[#e8e7e3] bg-white">
                <div className="flex items-center justify-between border-b border-[#e8e7e3] bg-[#f8f8f7] px-4 py-3">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">MCP endpoints</div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${overview?.reachable ? "bg-[#eaf3de] text-[#3b6d11]" : "bg-[#faeeda] text-[#854f0b]"}`}>
                    ● {overview?.reachable ? "reachable" : "missing API key"}
                  </span>
                </div>
                <div className="px-4 py-3">
                  {([
                    ["HTTP", overview?.http_url ?? "—", "http"],
                    ["SSE", overview?.sse_url ?? "—", "sse"],
                  ] as const).map(([label, value, key]) => (
                    <div key={key} className="mb-2 flex items-center gap-2 rounded-md border border-[#e8e7e3] bg-[#f3f2ef] px-3 py-2">
                      <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${key === "http" ? "bg-[#e6f1fb] text-[#185fa5]" : "bg-[#eeedfe] text-[#534ab7]"}`}>{label}</span>
                      <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[12px] text-[#1a1a1a]">{value}</span>
                      <button type="button" onClick={() => copyText(value, "URL copied")} className="rounded px-2 py-1 text-[11px] text-[#5f5e5a] hover:bg-[#f8f8f7]">
                        Copy
                      </button>
                    </div>
                  ))}
                  <p className="text-[11px] text-[#888780]">The URL contains only a non-secret key prefix. Send the full API key in the X-API-Key header (or Authorization: Bearer). Existing configs that relied on URL-only access must be updated. Each tool request revalidates the key; long-lived SSE streams recheck periodically.</p>
                  <p className="mt-2 text-[11px] text-[#854f0b]">Compatibility note: these are the existing MCP Connect HTTP tool-call endpoints, not a complete standard MCP JSON-RPC handshake. The SSE endpoint currently provides readiness and keep-alive only. Standard MCP clients may need an adapter; client configuration alone does not establish protocol compatibility.</p>
                </div>
              </div>

              <div className="mt-5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">2 — Choose your client</div>
              {CLIENT_GROUPS.map((group) => (
                <div key={group.title} className="mt-2">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#888780]">{group.title}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedClient(item.id)}
                        className={`rounded-md border px-3 py-1.5 text-[12px] ${selectedClient === item.id ? "border-[#1a1a1a] bg-[#f8f8f7] text-[#1a1a1a]" : "border-[#e8e7e3] bg-white text-[#5f5e5a] hover:text-[#1a1a1a]"}`}
                      >
                        <span className="mr-1">{item.icon}</span>
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <div className="mt-4 rounded-md border border-[#c8d8f0] bg-[#f0f4fb] px-3 py-2 text-[12px] text-[#1d3a6b]">{snippet.note}</div>
              <div className="mt-3 rounded-md border border-[#e8e7e3] bg-white">
                <div className="flex items-center justify-between border-b border-[#e8e7e3] px-3 py-2">
                  <div className="text-[11px] font-medium text-[#5f5e5a]">{selectedClientMeta.label} setup snippet</div>
                  <button type="button" onClick={() => copyText(snippet.code, "Config copied")} className="rounded border border-[#d3d1c7] px-2 py-0.5 text-[10px] text-[#5f5e5a]">
                    Copy
                  </button>
                </div>
                <pre className="overflow-auto whitespace-pre p-3 font-mono text-[11px] leading-[1.6] text-[#5f5e5a]">{snippet.code}</pre>
              </div>

              <div className="mt-4 rounded-md border border-[#e8e7e3] bg-white px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className={`inline-block h-2 w-2 rounded-full ${statusText.startsWith("Connected") ? "bg-[#639922]" : "bg-[#888780]"}`} />
                  <div className="text-[13px] font-medium text-[#1a1a1a]">{statusText}</div>
                </div>
                <div className="mt-1 text-[11px] font-mono text-[#888780]">{statusMeta}</div>
              </div>
            </>
          ) : null}

          {tab === "tools" ? (
            <>
              <div className="mb-3 rounded-md border border-[#c8d8f0] bg-[#f0f4fb] px-3 py-2 text-[12px] text-[#1d3a6b]">
                Tools exposed to the client depend on selected target and self-editing mode.
              </div>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">Standard tools</div>
              <div className="grid grid-cols-2 gap-2">
                {standardTools.map((tool) => (
                  <div key={tool.name} className="rounded-md border border-[#e8e7e3] bg-[#f8f8f7] px-3 py-2">
                    <div className="mb-1 flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#1a1a1a]">
                      {tool.name}
                      <span className="rounded bg-[#e6f1fb] px-1 py-0.5 text-[9px] text-[#185fa5]">standard</span>
                    </div>
                    <div className="text-[11px] text-[#888780]">{tool.description}</div>
                  </div>
                ))}
              </div>
              {selfEditTools.length > 0 ? (
                <>
                  <div className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">Self-editing tools</div>
                  <div className="grid grid-cols-2 gap-2">
                    {selfEditTools.map((tool) => (
                      <div key={tool.name} className="rounded-md border border-[#e8e7e3] bg-[#f8f8f7] px-3 py-2">
                        <div className="mb-1 flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#1a1a1a]">
                          {tool.name}
                          <span className="rounded bg-[#fbeaf0] px-1 py-0.5 text-[9px] text-[#993556]">self-edit</span>
                        </div>
                        <div className="text-[11px] text-[#888780]">{tool.description}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          ) : null}

          {tab === "connections" ? (
            <>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">Active connections · {connections.length}</div>
              {connections.length === 0 ? (
                <div className="rounded-md border border-[#e8e7e3] bg-white px-4 py-6 text-center text-[12px] text-[#888780]">
                  No active connections yet. Run “Test connection” to create one.
                </div>
              ) : (
                <div className="space-y-2">
                  {connections.map((conn) => (
                    <div key={conn.id} className="flex items-center gap-3 rounded-md border border-[#e8e7e3] bg-white px-3 py-3">
                      <div className="h-8 w-8 rounded-md border border-[#e8e7e3] bg-[#f8f8f7] text-center text-[16px] leading-8">
                        {conn.client_name.toLowerCase().includes("cursor") ? "⚡" : "🤖"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] font-medium text-[#1a1a1a]">{conn.client_name}</div>
                        <div className="truncate font-mono text-[11px] text-[#888780]">
                          {conn.target_name} · {conn.target_id} · {conn.transport.toUpperCase()}
                        </div>
                        <div className="mt-0.5 text-[10px] text-[#888780]">Last call: {formatAgo(conn.last_call_at)} · {conn.calls_today} calls today</div>
                      </div>
                      <span className="rounded-full bg-[#eaf3de] px-2 py-0.5 text-[10px] font-medium text-[#3b6d11]">● connected</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onRevokeConnection(conn.id)}
                        className="rounded border border-[#f09595] px-2 py-1 text-[11px] text-[#a32d2d] hover:bg-[#fcebeb] disabled:opacity-60"
                      >
                        Revoke
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}

          {tab === "logs" ? (
            <>
              <div className="mb-3 flex items-center justify-between">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">Recent MCP tool calls</div>
                <select value={toolFilter} onChange={(e) => setToolFilter(e.target.value)} className="h-7 rounded border border-[#d3d1c7] bg-white px-2 text-[11px] text-[#5f5e5a]">
                  <option value="all">All tools</option>
                  {overview?.tools.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-hidden rounded-xl border border-[#e8e7e3] bg-white">
                <div className="grid grid-cols-[110px_1fr_140px_90px_70px] border-b border-[#e8e7e3] bg-[#f8f8f7] px-3 py-2">
                  {["Time", "Tool", "Client", "Duration", "Status"].map((h) => (
                    <div key={h} className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[#888780]">
                      {h}
                    </div>
                  ))}
                </div>
                {logs.length === 0 ? (
                  <div className="px-3 py-5 text-center text-[12px] text-[#888780]">No MCP calls yet.</div>
                ) : (
                  logs.map((row) => (
                    <div key={row.id} className="grid grid-cols-[110px_1fr_140px_90px_70px] border-b border-[#e8e7e3] px-3 py-2 text-[12px] last:border-b-0">
                      <div className="font-mono text-[#888780]">{formatLogTime(row.time)}</div>
                      <div className="font-mono text-[#1a1a1a]">{row.tool_name}</div>
                      <div className="text-[#888780]">{row.client_name || "MCP client"}</div>
                      <div className="font-mono text-[#5f5e5a]">{row.duration_ms}ms</div>
                      <div>
                        <span className={`rounded-full px-2 py-0.5 text-[9px] font-medium ${row.status_code >= 400 ? "bg-[#faeeda] text-[#854f0b]" : "bg-[#eaf3de] text-[#3b6d11]"}`}>
                          {row.status_code}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {toast ? (
        <div className="fixed bottom-5 right-5 z-50 rounded-md bg-[#1a1a1a] px-4 py-2 text-[12px] text-white shadow">{toast}</div>
      ) : null}
      <PageHelpDrawer open={helpOpen} path={pathname ?? "/mcp-connect"} onClose={() => setHelpOpen(false)} />
    </div>
  );
}

