"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import {
  addAgentLayer,
  agentWorkspacePath,
  billingMeRequest,
  createAgent,
  createInstance,
  deleteAgent,
  deleteInstance,
  getLastAgentWorkspace,
  listAgents,
  listInstances,
  patchAgentLayer,
  type AgentDTO,
  type MemoryInstanceDTO,
} from "@/lib/api";
import {
  AGENT_TEMPLATES,
  AGENT_TEMPLATE_CATEGORY_LABELS,
  type AgentMemoryType,
  type AgentTemplateCategory,
  type AgentTemplateDefinition,
} from "@/lib/agent-templates";

const CATEGORY_COLOR: Record<
  AgentTemplateCategory,
  { color: string; bg: string; border: string }
> = {
  research: { color: "#3b82f6", bg: "#eff6ff", border: "#bfdbfe" },
  support: { color: "#22c55e", bg: "#f0fdf4", border: "#bbf7d0" },
  sales: { color: "#f59e0b", bg: "#fffbeb", border: "#fde68a" },
  hr: { color: "#8b5cf6", bg: "#f5f3ff", border: "#ddd6fe" },
  dev: { color: "#ef4444", bg: "#fef2f2", border: "#fecaca" },
  personal: { color: "#ec4899", bg: "#fdf2f8", border: "#fbcfe8" },
  finance: { color: "#14b8a6", bg: "#f0fdfa", border: "#99f6e4" },
  content: { color: "#f97316", bg: "#fff7ed", border: "#fed7aa" },
};

const MEMORY_STYLE: Record<AgentMemoryType, { label: string; color: string; bg: string; border: string }> = {
  rag: { label: "RAG", color: "#185fa5", bg: "#e6f1fb", border: "#b5d4f4" },
  wiki: { label: "Wiki", color: "#534ab7", bg: "#eeedfe", border: "#d6d2fc" },
  episodic: { label: "Episodic", color: "#3b6d11", bg: "#eaf3de", border: "#cfe3b6" },
  working: { label: "Working", color: "#854f0b", bg: "#faeeda", border: "#f0d4a8" },
  graph: { label: "Graph", color: "#993c1d", bg: "#faece7", border: "#f1cbbb" },
  reflective: { label: "Reflective", color: "#993556", bg: "#fbeaf0", border: "#f2cade" },
};

const MEMORY_LAYER_HINT: Record<AgentMemoryType, string> = {
  rag: "Retrieves relevant chunks from uploaded documents",
  wiki: "Maintains a structured knowledge base with cross-links",
  episodic: "Stores conversation and event history over time",
  graph: "Builds concept graphs and entity relationships",
  working: "Holds active context within a session",
  reflective: "Summarises and compresses long-term memory",
};

type Props = {
  token: string;
  onAgentsChanged?: () => void;
};

function summarizeProvisionError(error: unknown): string {
  const msg = error instanceof Error ? error.message : "Could not provision the template";
  const lower = msg.toLowerCase();
  if (lower.includes("instance limit")) {
    return "Your current plan has reached the instance limit. Upgrade your plan or remove unused instances.";
  }
  if (lower.includes("memory type not allowed")) {
    return "Your current plan does not allow one or more memory types required by this template.";
  }
  if (lower.includes("already assigned")) {
    return "A required standalone instance is already assigned to another agent. Try again or create new instances.";
  }
  return msg;
}

function assignStandaloneByType(instances: MemoryInstanceDTO[], agents: AgentDTO[]) {
  const attached = new Set<string>();
  for (const agent of agents) {
    for (const layer of agent.layers ?? []) {
      attached.add(layer.instance_id);
    }
  }

  const byType = new Map<AgentMemoryType, MemoryInstanceDTO[]>();
  for (const inst of instances) {
    if (inst.status === "archived") continue;
    if (attached.has(inst.id)) continue;
    const mt = inst.memory_type as AgentMemoryType;
    if (!(mt in MEMORY_STYLE)) continue;
    const list = byType.get(mt) ?? [];
    list.push(inst);
    byType.set(mt, list);
  }
  return byType;
}

export function AgentTemplatesCatalog({ token, onAgentsChanged }: Props) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | AgentTemplateCategory>("all");
  const [selected, setSelected] = useState<AgentTemplateDefinition | null>(null);
  const [provisioningTemplateId, setProvisioningTemplateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canManageWorkspace, setCanManageWorkspace] = useState(true);

  const allCategories = useMemo(() => Object.keys(AGENT_TEMPLATE_CATEGORY_LABELS) as AgentTemplateCategory[], []);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...AGENT_TEMPLATES].sort((a, b) => Number(b.popular) - Number(a.popular));
    return sorted.filter((template) => {
      const categoryMatch = category === "all" || template.category === category;
      if (!categoryMatch) return false;
      if (!q) return true;
      return (
        template.name.toLowerCase().includes(q) ||
        template.tagline.toLowerCase().includes(q) ||
        template.description.toLowerCase().includes(q) ||
        template.usecases.some((item) => item.toLowerCase().includes(q))
      );
    });
  }, [category, search]);

  const stats = useMemo(() => {
    const layerCounts = AGENT_TEMPLATES.map((template) => template.layers.length);
    const minLayers = Math.min(...layerCounts);
    const maxLayers = Math.max(...layerCounts);
    return {
      templates: AGENT_TEMPLATES.length,
      categories: allCategories.length,
      layersRange: `${minLayers}–${maxLayers}`,
    };
  }, [allCategories.length]);

  async function provisionTemplate(template: AgentTemplateDefinition) {
    if (!token || provisioningTemplateId || !canManageWorkspace) return;

    setProvisioningTemplateId(template.id);
    setError(null);

    let createdAgentId: string | null = null;
    const createdInstanceIds: string[] = [];
    try {
      const [instances, agents] = await Promise.all([
        listInstances(token),
        listAgents(token),
      ]);
      const workspace = getLastAgentWorkspace();
      setCanManageWorkspace(workspace?.type !== "organization" || (workspace.can_manage && workspace.can_create));
      if (workspace?.type === "organization" && !workspace.can_create) {
        throw new Error("This organization workspace cannot create agents on its current plan.");
      }
      if (workspace?.type === "organization" && !workspace.billing_available) {
        throw new Error("Organization billing is unavailable; an owner or admin must assign a plan before provisioning templates.");
      }
      const billing = workspace?.type === "organization" ? null : await billingMeRequest(token);

      const poolByType = assignStandaloneByType(instances, agents);
      const requiredTypes = [...new Set(template.layers.map((layer) => layer.memoryType))];

      const plan = workspace?.type === "organization" ? workspace.plan : billing?.plan;
      const allowedTypes = new Set((plan?.allowed_memory_types ?? []).map((item) => item.toLowerCase()));
      const blocked = requiredTypes.filter((memoryType) => allowedTypes.size > 0 && !allowedTypes.has(memoryType));
      if (plan?.reflective_enabled === false && requiredTypes.includes("reflective")) blocked.push("reflective");
      if (blocked.length > 0) {
        throw new Error(
          `Template requires memory types not available on your plan: ${blocked.map((item) => MEMORY_STYLE[item].label).join(", ")}`,
        );
      }

      const missingTypes = requiredTypes.filter((memoryType) => (poolByType.get(memoryType)?.length ?? 0) === 0);
      const maxInstances = plan?.max_instances ?? 0;
      const activeInstancesCount = instances.filter((inst) => inst.status !== "archived").length;
      const isUnlimited = maxInstances >= 100000;
      if (!isUnlimited && maxInstances > 0 && activeInstancesCount + missingTypes.length > maxInstances) {
        throw new Error("instance limit reached for your plan");
      }

      const usedStandaloneIds = new Set<string>();
      const assignments: Array<{ instanceId: string; role: string; priority: number; enabled: boolean; memoryType: AgentMemoryType }> =
        [];

      const sortedLayers = [...template.layers].sort((a, b) => a.priority - b.priority);
      for (const layer of sortedLayers) {
        const candidates = poolByType.get(layer.memoryType) ?? [];
        const available = candidates.find((candidate) => !usedStandaloneIds.has(candidate.id));

        let instanceId = "";
        if (available) {
          instanceId = available.id;
          usedStandaloneIds.add(instanceId);
        } else {
          instanceId = await createInstance(token, {
            name: layer.instanceName,
            memory_type: layer.memoryType,
            config: layer.instanceConfig,
          });
          createdInstanceIds.push(instanceId);
        }

        assignments.push({
          instanceId,
          role: layer.role,
          priority: layer.priority,
          enabled: layer.enabled,
          memoryType: layer.memoryType,
        });
      }

      const layerWeights: Record<string, number> = {};
      for (const layer of template.layers) {
        layerWeights[layer.memoryType] = layer.weight;
      }

      const config: Record<string, unknown> = {
        ...template.agent.config,
        layer_weights: layerWeights,
      };

      createdAgentId = await createAgent(token, template.agent.name, template.agent.description, config);
      for (const layer of assignments) {
        await addAgentLayer(token, createdAgentId, {
          instance_id: layer.instanceId,
          role: layer.role,
          priority: layer.priority,
        });
        if (!layer.enabled) {
          await patchAgentLayer(token, createdAgentId, layer.instanceId, { enabled: false });
        }
      }

      onAgentsChanged?.();
      router.push(agentWorkspacePath(`/${createdAgentId}`));
    } catch (e) {
      if (createdAgentId) {
        try {
          await deleteAgent(token, createdAgentId);
        } catch {
          // Rollback best-effort.
        }
      }
      if (createdInstanceIds.length > 0) {
        await Promise.all(
          createdInstanceIds.map(async (instanceId) => {
            try {
              await deleteInstance(token, instanceId);
            } catch {
              // Rollback best-effort.
            }
          }),
        );
      }
      setError(summarizeProvisionError(e));
    } finally {
      setProvisioningTemplateId(null);
    }
  }

  return (
    <div className="min-h-0 flex-1 bg-[#efefec]">
      <header className="sticky top-0 z-10 flex h-12 items-center justify-between border-b border-[#e2e2de] bg-[#efefec] px-7">
        <div className="flex items-center gap-2 text-[13px]">
          <Link href={agentWorkspacePath()} className="text-[#6b6b65] hover:text-[#1a1a18]">
            Agents
          </Link>
          <span className="text-[#9b9b93]">›</span>
          <span className="text-[13.5px] font-semibold text-[#1a1a18]">Templates</span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={agentWorkspacePath("/new")}
            className="rounded-md border border-[#e2e2de] bg-white px-3 py-1.5 text-[12.5px] text-[#6b6b65] hover:bg-[#eaeae6]"
          >
            Build from scratch
          </Link>
          <Link
            href={agentWorkspacePath("/new")}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1a1a18] px-3.5 py-1.5 text-[13px] font-medium text-white hover:opacity-85"
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2" aria-hidden>
              <path d="M8 2v12M2 8h12" />
            </svg>
            New agent
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-[1200px] px-7 py-7">
        {error ? (
          <div className="mb-4 rounded-md border border-[#f09595] bg-[#fcebeb] px-3 py-2 text-[12px] text-[#a32d2d]">
            {error}
          </div>
        ) : null}

        <div className="mb-6 rounded-md border border-[#99f6e4] bg-[#f0fdfa] px-3.5 py-2.5 text-[12px] text-[#0f766e]">
          Templates provision a ready agent automatically. Missing instances are created with recommended defaults, so users only need
          to upload content afterward.
        </div>

        <div className="mb-7 flex items-end justify-between gap-5">
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#9b9b93]">Agent Templates</div>
            <h1 className="mb-2 text-[22px] font-bold leading-tight text-[#1a1a18]">Choose a starting point</h1>
            <p className="max-w-[550px] text-[13.5px] leading-relaxed text-[#6b6b65]">
              Ready-made agents with pre-configured memory layers, synthesis settings and ingest recommendations. Deploy in one click
              and customise any time.
            </p>
          </div>
        </div>

        <section className="mb-6 grid grid-cols-1 overflow-hidden rounded-[10px] border border-[#e2e2de] bg-white sm:grid-cols-2 xl:grid-cols-4">
          <div className="border-b border-r border-[#eaeae6] px-4 py-3.5 sm:border-b-0 xl:border-b-0">
            <div className="font-mono text-[20px] font-bold leading-none text-[#1a1a18]">{stats.templates}</div>
            <div className="mt-1 text-[11px] text-[#6b6b65]">Templates available</div>
          </div>
          <div className="border-b border-r border-[#eaeae6] px-4 py-3.5 sm:border-b-0 xl:border-b-0">
            <div className="font-mono text-[20px] font-bold leading-none text-[#1a1a18]">{stats.categories}</div>
            <div className="mt-1 text-[11px] text-[#6b6b65]">Categories</div>
          </div>
          <div className="border-b border-r border-[#eaeae6] px-4 py-3.5 sm:border-b-0 xl:border-b-0">
            <div className="font-mono text-[20px] font-bold leading-none text-[#1a1a18]">{stats.layersRange}</div>
            <div className="mt-1 text-[11px] text-[#6b6b65]">Memory layers per agent</div>
          </div>
          <div className="px-4 py-3.5">
            <div className="font-mono text-[20px] font-bold leading-none text-[#1a1a18]">~30s</div>
            <div className="mt-1 text-[11px] text-[#6b6b65]">Time to deploy</div>
          </div>
        </section>

        <div className="mb-6 flex flex-wrap items-center gap-2.5">
          <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-md border border-[#e2e2de] bg-white px-3 py-2">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="text-[#9b9b93]" aria-hidden>
              <circle cx="6.5" cy="6.5" r="4.5" />
              <path d="M10 10l3 3" />
            </svg>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search templates…"
              className="w-full border-0 bg-transparent text-[13px] text-[#1a1a18] outline-none placeholder:text-[#9b9b93]"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategory("all")}
              className={`rounded-[20px] border px-3 py-1 text-[12px] font-medium transition-colors ${
                category === "all"
                  ? "border-[#1a1a18] bg-[#1a1a18] text-white"
                  : "border-[#e2e2de] bg-white text-[#6b6b65] hover:border-[#c8c8c4] hover:text-[#1a1a18]"
              }`}
            >
              All
            </button>
            {allCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-[20px] border px-3 py-1 text-[12px] font-medium transition-colors ${
                  category === cat
                    ? "border-[#1a1a18] bg-[#1a1a18] text-white"
                    : "border-[#e2e2de] bg-white text-[#6b6b65] hover:border-[#c8c8c4] hover:text-[#1a1a18]"
                }`}
              >
                {AGENT_TEMPLATE_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>
        </div>

        {filteredTemplates.length === 0 ? (
          <div className="rounded-[10px] border border-[#e2e2de] bg-white px-6 py-12 text-center">
            <div className="mb-2 text-[30px] opacity-30">🔍</div>
            <div className="text-[15px] font-semibold text-[#6b6b65]">No templates match</div>
            <div className="mt-1 text-[13px] text-[#9b9b93]">Try a different search term or category.</div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredTemplates.map((template) => {
              const categoryStyle = CATEGORY_COLOR[template.category];
              const isProvisioning = provisioningTemplateId === template.id;
              return (
                <article
                  key={template.id}
                  className="relative flex flex-col overflow-hidden rounded-[10px] border border-[#e2e2de] bg-white transition-[border-color,box-shadow,transform] hover:-translate-y-[1px] hover:border-[#c0c0ba] hover:shadow-[0_4px_16px_rgba(0,0,0,0.06)]"
                >
                  {template.popular ? (
                    <div className="absolute right-3 top-3 rounded-[10px] border border-[#fde68a] bg-[#fef3c7] px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.05em] text-[#92400e]">
                      ⭐ Popular
                    </div>
                  ) : null}
                  <div className="flex items-start gap-3 border-b border-[#eaeae6] px-[18px] py-4">
                    <div className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[9px] text-[18px]" style={{ background: template.iconBg }}>
                      {template.icon}
                    </div>
                    <div className="min-w-0 flex-1 pr-14">
                      <h3 className="text-[14px] font-semibold text-[#1a1a18]">{template.name}</h3>
                      <p className="mt-0.5 text-[12px] leading-snug text-[#6b6b65]">{template.tagline}</p>
                    </div>
                    <span
                      className="shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold"
                      style={{
                        color: categoryStyle.color,
                        background: categoryStyle.bg,
                        border: `1px solid ${categoryStyle.border}`,
                      }}
                    >
                      {AGENT_TEMPLATE_CATEGORY_LABELS[template.category]}
                    </span>
                  </div>
                  <div className="flex-1 px-[18px] py-[14px]">
                    <p className="mb-3 text-[12.5px] leading-relaxed text-[#6b6b65]">{template.description}</p>
                    <div className="mb-3 flex flex-wrap gap-1">
                      {template.layers.map((layer) => {
                        const style = MEMORY_STYLE[layer.memoryType];
                        return (
                          <span
                            key={`${template.id}-${layer.memoryType}`}
                            className="rounded border px-2 py-0.5 font-mono text-[10.5px]"
                            style={{ color: style.color, background: style.bg, borderColor: style.border }}
                          >
                            {style.label}
                          </span>
                        );
                      })}
                    </div>
                    <ul className="space-y-1 text-[12px] text-[#6b6b65]">
                      {template.usecases.slice(0, 3).map((usecase) => (
                        <li key={usecase} className="flex items-start gap-1.5 leading-snug">
                          <span className="text-[14px] leading-none text-[#9b9b93]">·</span>
                          <span>{usecase}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex items-center justify-between border-t border-[#eaeae6] px-[18px] py-2.5">
                    <div className="flex gap-3 text-[11px] text-[#9b9b93]">
                      <span>{template.layers.length} layers</span>
                      <span>~30s deploy</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelected(template)}
                        className="rounded-md border border-[#e2e2de] px-3 py-1 text-[12px] text-[#6b6b65] hover:bg-[#eaeae6]"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        disabled={!canManageWorkspace || isProvisioning || provisioningTemplateId != null}
                        onClick={() => void provisionTemplate(template)}
                        className="rounded-md bg-[#1a1a18] px-3 py-1 text-[12px] font-medium text-white hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {isProvisioning ? "Creating…" : "Use →"}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {selected ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.22)] px-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setSelected(null);
            }
          }}
        >
          <div className="max-h-[90vh] w-full max-w-[500px] overflow-y-auto rounded-[14px] border border-[#e2e2de] bg-white shadow-[0_20px_60px_rgba(0,0,0,0.14)]">
            <div className="flex items-start gap-3.5 border-b border-[#eaeae6] px-6 pb-[18px] pt-[22px]">
              <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[12px] text-[22px]" style={{ background: selected.iconBg }}>
                {selected.icon}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-[17px] font-bold text-[#1a1a18]">{selected.name}</h2>
                <p className="mt-1 text-[13px] text-[#6b6b65]">{selected.tagline}</p>
              </div>
              <button type="button" className="text-[20px] leading-none text-[#9b9b93] hover:text-[#1a1a18]" onClick={() => setSelected(null)}>
                ✕
              </button>
            </div>

            <div className="px-6 py-5">
              <section className="mb-5">
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#9b9b93]">What it does</h3>
                <p className="text-[13.5px] leading-relaxed text-[#6b6b65]">{selected.description}</p>
              </section>

              <section className="mb-5">
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#9b9b93]">
                  Memory layers ({selected.layers.length})
                </h3>
                <div className="space-y-2">
                  {selected.layers.map((layer) => {
                    const style = MEMORY_STYLE[layer.memoryType];
                    return (
                      <div key={`${selected.id}-modal-${layer.memoryType}`} className="flex items-center gap-2.5 rounded-md border border-[#e2e2de] bg-[#efefec] px-3 py-2.5">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: style.color }} />
                        <div>
                          <div className="font-mono text-[12.5px] font-medium text-[#1a1a18]">{style.label}</div>
                          <div className="text-[12px] text-[#6b6b65]">{MEMORY_LAYER_HINT[layer.memoryType]}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="mb-5">
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#9b9b93]">Use cases</h3>
                <div className="space-y-1.5">
                  {selected.usecases.map((usecase, idx) => (
                    <div key={usecase} className="flex items-start gap-2 text-[13px] text-[#6b6b65]">
                      <span className="mt-[1px] inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-[#e2e2de] bg-[#efefec] text-[9px] text-[#9b9b93]">
                        {idx + 1}
                      </span>
                      <span>{usecase}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.07em] text-[#9b9b93]">Recommended ingest sources</h3>
                <div className="flex flex-wrap gap-1.5">
                  {selected.ingestSources.map((item) => (
                    <span key={item} className="rounded-[5px] border border-[#e2e2de] bg-[#efefec] px-2.5 py-1 font-mono text-[11.5px] text-[#6b6b65]">
                      {item}
                    </span>
                  ))}
                </div>
              </section>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#eaeae6] px-6 py-4">
              <button
                type="button"
                className="rounded-md border border-[#e2e2de] bg-white px-3 py-1.5 text-[12.5px] text-[#6b6b65] hover:bg-[#eaeae6]"
                onClick={() => setSelected(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void provisionTemplate(selected)}
                disabled={!canManageWorkspace || provisioningTemplateId != null}
                className="rounded-md bg-[#1a1a18] px-3.5 py-1.5 text-[13px] font-medium text-white hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {provisioningTemplateId === selected.id ? "Creating…" : "Use this template →"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

