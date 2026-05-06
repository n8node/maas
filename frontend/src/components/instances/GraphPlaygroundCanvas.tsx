"use client";

import * as d3 from "d3";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";

import type { GraphEntityDTO, GraphRelationDTO, GraphTraverseEdgeDTO } from "@/lib/api";

/* ─── Palettes (align with design / 18-graph-playground.html) ─── */

const ENTITY_PALETTE: Record<string, { bg: string; col: string; border: string }> = {
  entity: { bg: "#faeeda", col: "#854f0b", border: "#f0c070" },
  fact: { bg: "#e6f1fb", col: "#185fa5", border: "#90c0f0" },
  project: { bg: "#eeedfe", col: "#534ab7", border: "#b0a8f0" },
  event: { bg: "#eaf3de", col: "#3b6d11", border: "#90cc70" },
  goal: { bg: "#fbeaf0", col: "#993556", border: "#f0a0c0" },
  belief: { bg: "#faece7", col: "#993c1d", border: "#f0a080" },
  note: { bg: "#f3f2ef", col: "#888780", border: "#d3d1c7" },
  organization: { bg: "#faeeda", col: "#854f0b", border: "#f0c070" },
  person: { bg: "#fbeaf0", col: "#993556", border: "#f0a0c0" },
  product: { bg: "#e6f1fb", col: "#185fa5", border: "#90c0f0" },
  component: { bg: "#eeedfe", col: "#534ab7", border: "#b0a8f0" },
  infrastructure: { bg: "#eaf3de", col: "#3b6d11", border: "#90cc70" },
  concept: { bg: "#eeedfe", col: "#534ab7", border: "#b0a8f0" },
};

const DEFAULT_ENTITY = { bg: "#faece7", col: "#993c1d", border: "#e8a080" };

function entityColors(entityType: string) {
  const k = entityType.toLowerCase();
  return ENTITY_PALETTE[k] ?? DEFAULT_ENTITY;
}

function relationEdgeColor(relationType: string): string {
  const t = relationType.toLowerCase().replace(/\s+/g, "_");
  if (t.includes("conflict")) return "#a32d2d";
  if (t.includes("cause")) return "#993c1d";
  if (t.includes("support")) return "#3b6d11";
  if (t.includes("instance")) return "#185fa5";
  if (t.includes("enable")) return "#534ab7";
  if (t.includes("depend")) return "#854f0b";
  if (t.includes("part_of") || t.includes("partof")) return "#0f766e";
  if (t.includes("evolv")) return "#993556";
  if (t.includes("related")) return "#888780";
  const map: Record<string, string> = {
    enables: "#534ab7",
    depends_on: "#854f0b",
    supports: "#3b6d11",
    conflicts_with: "#a32d2d",
    causes: "#993c1d",
    instance_of: "#185fa5",
    part_of: "#0f766e",
    evolved_into: "#993556",
    related_to: "#888780",
  };
  return map[t] ?? "#888780";
}

function trustStroke(state: string): { col: string; dash: string } {
  const s = state.toLowerCase();
  if (s === "stale") return { col: "#ba7517", dash: "5 4" };
  if (s === "disputed") return { col: "#a32d2d", dash: "" };
  if (s === "weak" || s === "weakened") return { col: "#a32d2d", dash: "5 4" };
  if (s === "archived") return { col: "#888780", dash: "3 3" };
  return { col: "#639922", dash: "" };
}

type SimNode = GraphEntityDTO & d3.SimulationNodeDatum;

type SimLink = d3.SimulationLinkDatum<SimNode> & { rel: GraphRelationDTO };

function linkKey(from: string, to: string) {
  return `${from}\0${to}`;
}

function nodeRadius(ent: GraphEntityDTO, degree: number): number {
  return 12 + Math.min(degree * 2.2, 17);
}

function degreeFor(id: string, pairs: Array<{ s: string; t: string }>): number {
  return pairs.filter((p) => p.s === id || p.t === id).length;
}

/** Fit graph bounding box into the viewport (SVG pixel space before zoom). */
function computeFitTransform(
  nodes: SimNode[],
  pairs: Array<{ s: string; t: string }>,
  width: number,
  height: number,
): d3.ZoomTransform | null {
  if (width < 8 || height < 8) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of nodes) {
    if (d.x == null || d.y == null) continue;
    const deg = degreeFor(d.id, pairs);
    const r = nodeRadius(d, deg) + 8;
    minX = Math.min(minX, d.x - r);
    minY = Math.min(minY, d.y - r);
    maxX = Math.max(maxX, d.x + r);
    maxY = Math.max(maxY, d.y + r);
  }
  if (!Number.isFinite(minX)) return null;
  const bw = maxX - minX || 1;
  const bh = maxY - minY || 1;
  const k = Math.min(2.2, 0.88 * Math.min(width / bw, height / bh));
  const tx = width / 2 - (k * (minX + maxX)) / 2;
  const ty = height / 2 - (k * (minY + maxY)) / 2;
  return d3.zoomIdentity.translate(tx, ty).scale(k);
}

function wrapLabelLines(name: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ["—"];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxCharsPerLine && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const one = lines.slice(0, maxLines).join(" ");
    return [one.length > maxCharsPerLine + 3 ? `${one.slice(0, maxCharsPerLine)}…` : `${one}…`];
  }
  return lines;
}

const GRAPH_CAP = 100;

export function GraphPlaygroundCanvas({
  entities,
  relations,
  startEntityField,
  onStartEntityChange,
  traversePathEdges,
}: {
  entities: GraphEntityDTO[];
  relations: GraphRelationDTO[];
  startEntityField: string;
  onStartEntityChange: (name: string) => void;
  traversePathEdges: GraphTraverseEdgeDTO[] | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const simRef = useRef<d3.Simulation<SimNode, undefined> | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const gRef = useRef<d3.Selection<SVGGElement, unknown, null, undefined> | null>(null);
  const apiRef = useRef<{ setHighlight: (id: string | null) => void } | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  /** After user pans/zooms, do not auto-fit on simulation settle or debounced resize. */
  const userViewportLockRef = useRef(false);

  const [size, setSize] = useState({ w: 640, h: 380 });
  const [disabledEntityTypes, setDisabledEntityTypes] = useState<Set<string>>(new Set());
  const [disabledRelationTypes, setDisabledRelationTypes] = useState<Set<string>>(new Set());
  const [graphSearch, setGraphSearch] = useState("");
  const [legendOpen, setLegendOpen] = useState(false);
  const [layoutNonce, setLayoutNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; content: React.ReactNode } | null>(null);
  selectedIdRef.current = selectedId;

  const sizeRef = useRef(size);
  sizeRef.current = size;

  const traverseSet = useMemo(() => {
    const s = new Set<string>();
    if (!traversePathEdges) return s;
    for (const e of traversePathEdges) {
      s.add(linkKey(e.from_entity_id, e.to_entity_id));
    }
    return s;
  }, [traversePathEdges]);

  const entityTypesInData = useMemo(() => {
    const u = new Set<string>();
    for (const e of entities) u.add(e.entity_type.toLowerCase() || "entity");
    return [...u].sort();
  }, [entities]);

  const relationTypesInData = useMemo(() => {
    const u = new Set<string>();
    for (const r of relations) {
      const t = (r.relation_type || "related").toLowerCase();
      u.add(t);
    }
    return [...u].sort();
  }, [relations]);

  const { visibleEntities, visibleRelations, idSet, linkPairs } = useMemo(() => {
    const search = graphSearch.trim().toLowerCase();
    let ents = entities.filter((e) => !disabledEntityTypes.has((e.entity_type || "entity").toLowerCase()));
    ents = ents.filter(
      (e) =>
        !search ||
        e.name.toLowerCase().includes(search) ||
        e.id.toLowerCase() === search ||
        e.id.toLowerCase().includes(search),
    );
    ents = [...ents].sort((a, b) => (b.relation_count ?? 0) - (a.relation_count ?? 0)).slice(0, GRAPH_CAP);
    const ids = new Set(ents.map((e) => e.id));
    let rels = relations.filter((r) => {
      if (r.state === "archived") return false;
      const rt = (r.relation_type || "related").toLowerCase();
      if (disabledRelationTypes.has(rt)) return false;
      return ids.has(r.from_entity_id) && ids.has(r.to_entity_id);
    });
    const pairs = rels.map((r) => ({ s: r.from_entity_id, t: r.to_entity_id }));
    return { visibleEntities: ents, visibleRelations: rels, idSet: ids, linkPairs: pairs };
  }, [entities, relations, disabledEntityTypes, disabledRelationTypes, graphSearch]);

  useEffect(() => {
    const q = startEntityField.trim().toLowerCase();
    if (!q) return;
    const hit = entities.find((e) => e.name.toLowerCase() === q || e.id.toLowerCase() === q);
    if (hit) setSelectedId(hit.id);
  }, [startEntityField, entities]);

  const selectedEntity = useMemo(
    () => (selectedId ? entities.find((e) => e.id === selectedId) ?? null : null),
    [selectedId, entities],
  );

  const outgoingRels = useMemo(
    () => (selectedId ? relations.filter((r) => r.from_entity_id === selectedId) : []),
    [relations, selectedId],
  );
  const incomingRels = useMemo(
    () => (selectedId ? relations.filter((r) => r.to_entity_id === selectedId) : []),
    [relations, selectedId],
  );

  const resize = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width > 40 && r.height > 40) setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
  }, []);

  useEffect(() => {
    resize();
    const raf = requestAnimationFrame(() => resize());
    const ro = new ResizeObserver(() => resize());
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [resize]);

  const fitToNodes = useCallback(
    (animate = true) => {
      const nodes = nodesRef.current;
      const svg = svgRef.current;
      const zoom = zoomRef.current;
      if (!nodes.length || !svg || !zoom) return;
      const width = svg.clientWidth || size.w;
      const height = svg.clientHeight || size.h;
      const t = computeFitTransform(nodes, linkPairs as Array<{ s: string; t: string }>, width, height);
      if (!t) return;
      const sel = d3.select(svg);
      if (animate) sel.interrupt().transition().duration(380).call(zoom.transform, t);
      else sel.interrupt().call(zoom.transform, t);
    },
    [size.w, size.h, linkPairs],
  );

  const fitToNodesRef = useRef(fitToNodes);
  fitToNodesRef.current = fitToNodes;

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || visibleEntities.length === 0) {
      simRef.current?.stop();
      simRef.current = null;
      return;
    }

    userViewportLockRef.current = false;

    let cancelled = false;

    const wrapEl = wrapRef.current;
    const br = wrapEl?.getBoundingClientRect();
    let width = Math.floor(br?.width ?? 0);
    let height = Math.floor(br?.height ?? 0);
    if (width < 48 || height < 48) {
      width = sizeRef.current.w;
      height = sizeRef.current.h;
    }
    const svg = d3.select(svgEl);
    svg.selectAll("*").remove();

    const pairs = visibleRelations.map((r) => ({ s: r.from_entity_id, t: r.to_entity_id }));

    const simNodes: SimNode[] = visibleEntities.map((e) => ({ ...e }));
    const simLinks: SimLink[] = visibleRelations.map((r) => ({
      source: r.from_entity_id,
      target: r.to_entity_id,
      rel: r,
    }));

    const markerId = `arr-${Math.random().toString(36).slice(2, 9)}`;
    const defs = svg.append("defs");
    defs
      .append("marker")
      .attr("id", markerId)
      .attr("viewBox", "0 -4 10 8")
      .attr("refX", 18)
      .attr("refY", 0)
      .attr("markerWidth", 6)
      .attr("markerHeight", 6)
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M0,-4L10,0L0,4")
      .attr("fill", "#b0ada5");

    const gRoot = svg.append("g");
    gRef.current = gRoot;

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.12, 4])
      .on("zoom", (ev) => {
        if (ev.sourceEvent) userViewportLockRef.current = true;
        gRoot.attr("transform", ev.transform.toString());
      });
    zoomRef.current = zoom;
    svg.call(zoom).on("dblclick.zoom", null);

    const linkG = gRoot.append("g").attr("class", "links");
    const linkSel = linkG
      .selectAll<SVGLineElement, SimLink>("line")
      .data(simLinks)
      .join("line")
      .attr("stroke", (d) => relationEdgeColor(d.rel.relation_type))
      .attr("stroke-opacity", 0.72)
      .attr("stroke-width", (d) => 1 + (d.rel.confidence ?? 0.5) * 2.2)
      .attr("marker-end", `url(#${markerId})`);

    const linkLabelSel = gRoot
      .append("g")
      .selectAll<SVGTextElement, SimLink>("text")
      .data(simLinks)
      .join("text")
      .attr("font-size", 9)
      .attr("fill", "#888780")
      .attr("text-anchor", "middle")
      .style("pointer-events", "none")
      .style("opacity", 0)
      .text((d) => d.rel.relation_type.replace(/_/g, " "));

    const nodeG = gRoot
      .append("g")
      .selectAll<SVGGElement, SimNode>("g")
      .data(simNodes)
      .join("g")
      .style("cursor", "pointer");

    function shortenLine(
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      r1: number,
      r2: number,
    ): { x1: number; y1: number; x2: number; y2: number } {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      return { x1: x1 + ux * r1, y1: y1 + uy * r1, x2: x2 - ux * r2, y2: y2 - uy * r2 };
    }

    function ringDash(conf: number, rRing: number): string {
      const c = 2 * Math.PI * rRing;
      const v = Math.max(0, Math.min(1, conf));
      return `${c * v} ${c * (1 - v)}`;
    }

    nodeG
      .append("circle")
      .attr("class", "conf-ring")
      .attr("fill", "none")
      .attr("stroke-width", 1)
      .attr("stroke-opacity", 0.45)
      .attr("transform", "rotate(-90)");

    const mainCircle = nodeG
      .append("circle")
      .attr("class", "node-main")
      .attr("stroke-width", 2);

    const textEl = nodeG
      .append("text")
      .attr("text-anchor", "middle")
      .attr("dy", "-0.15em")
      .style("pointer-events", "none")
      .style("font-size", "10px")
      .style("font-weight", "500");

    nodeG.each(function (d) {
      const deg = degreeFor(d.id, pairs);
      const r = nodeRadius(d, deg);
      const lines = wrapLabelLines(d.name, 11, 2);
      const t = d3.select(this).select("text");
      t.selectAll("*").remove();
      lines.forEach((ln, i) => {
        t.append("tspan")
          .attr("x", 0)
          .attr("dy", i === 0 ? `${-(lines.length - 1) * 0.65}em` : "1.05em")
          .text(ln);
      });
    });

    function applyNodeVisuals() {
      nodeG.each(function (d) {
        const deg = degreeFor(d.id, pairs);
        const r = nodeRadius(d, deg);
        const pal = entityColors(d.entity_type || "entity");
        const ts = trustStroke(d.state || "active");
        const g = d3.select(this);
        g.select(".conf-ring")
          .attr("r", r + 4)
          .attr("stroke", pal.col)
          .attr("stroke-dasharray", ringDash(d.confidence ?? 0.5, r + 4));
        g.select(".node-main")
          .attr("r", r)
          .attr("fill", pal.bg)
          .attr("stroke", ts.col)
          .attr("stroke-dasharray", ts.dash || "none");
        g.select("text").style("fill", pal.col);
      });
    }

    applyNodeVisuals();

    const simulation = d3
      .forceSimulation(simNodes)
      .force(
        "link",
        d3
          .forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance((d) => 88 + (d.rel.confidence ?? 0.5) * 36)
          .strength(0.5),
      )
      .force("charge", d3.forceManyBody().strength(-320))
      .force("center", d3.forceCenter(width / 2, height / 2))
      .force(
        "collide",
        d3.forceCollide<SimNode>().radius((d) => nodeRadius(d, degreeFor(d.id, pairs)) + 10),
      )
      .alphaDecay(0.028);

    simRef.current = simulation;
    nodesRef.current = simNodes;

    function setDimNeighbors(focusId: string | null) {
      if (!focusId) {
        nodeG.style("opacity", 1);
        linkSel.style("opacity", 0.72);
        linkLabelSel.style("opacity", 0);
        return;
      }
      const neigh = new Set<string>([focusId]);
      simLinks.forEach((l) => {
        const s = (l.source as SimNode).id;
        const t = (l.target as SimNode).id;
        if (s === focusId || t === focusId) {
          neigh.add(s);
          neigh.add(t);
        }
      });
      nodeG.style("opacity", (d) => (neigh.has(d.id) ? 1 : 0.14));
      linkSel.style("opacity", (d) => {
        const s = (d.source as SimNode).id;
        const t = (d.target as SimNode).id;
        return s === focusId || t === focusId ? 0.92 : 0.1;
      });
      linkLabelSel.style("opacity", (d) => {
        const s = (d.source as SimNode).id;
        const t = (d.target as SimNode).id;
        return s === focusId || t === focusId ? 1 : 0;
      });
    }

    function applyTraverseHighlight() {
      linkSel
        .attr("stroke-width", (d) => {
          const s = (d.source as SimNode).id;
          const t = (d.target as SimNode).id;
          const onPath = traverseSet.has(linkKey(s, t));
          const base = 1 + (d.rel.confidence ?? 0.5) * 2.2;
          return onPath ? base + 3 : base;
        })
        .attr("stroke-opacity", (d) => {
          const s = (d.source as SimNode).id;
          const t = (d.target as SimNode).id;
          const onPath = traverseSet.has(linkKey(s, t));
          return traverseSet.size && !onPath ? 0.18 : onPath ? 1 : 0.72;
        });
    }

    applyTraverseHighlight();

    linkSel
      .on("mouseenter", (ev, d) => {
        setTooltip({
          x: ev.clientX,
          y: ev.clientY,
          content: (
            <div className="text-[11px]">
              <div className="font-medium text-ink">{d.rel.relation_type.replace(/_/g, " ")}</div>
              <div className="mt-1 text-subtle">Confidence {(d.rel.confidence ?? 0).toFixed(2)}</div>
            </div>
          ),
        });
      })
      .on("mouseleave", () => setTooltip(null));

    const drag = d3
      .drag<SVGGElement, SimNode>()
      .on("start", (ev, d) => {
        ev.sourceEvent?.stopPropagation();
        if (!ev.active) simulation.alphaTarget(0.15).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on("drag", (ev, d) => {
        d.fx = ev.x;
        d.fy = ev.y;
      })
      .on("end", (ev, d) => {
        if (!ev.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
      });

    nodeG.call(drag);

    nodeG
      .on("mouseenter", (ev, d) => {
        setDimNeighbors(d.id);
        const deg = degreeFor(d.id, pairs);
        const ts = trustStroke(d.state || "active");
        const pal = entityColors(d.entity_type || "entity");
        setTooltip({
          x: ev.clientX,
          y: ev.clientY,
          content: (
            <div className="text-[11px]">
              <div className="font-medium text-ink">{d.name}</div>
              <div className="mt-1 text-subtle">
                <span style={{ color: pal.col }}>{d.entity_type || "entity"}</span>
                {" · "}
                <span style={{ color: ts.col }}>{d.state || "active"}</span>
              </div>
              <div className="mt-1 text-subtle">Confidence {(d.confidence ?? 0).toFixed(2)}</div>
              <div className="text-subtle">Relations {deg}</div>
            </div>
          ),
        });
      })
      .on("mouseleave", () => {
        if (selectedIdRef.current) setDimNeighbors(selectedIdRef.current);
        else setDimNeighbors(null);
        setTooltip(null);
      })
      .on("click", (ev, d) => {
        ev.stopPropagation();
        setSelectedId(d.id);
        onStartEntityChange(d.name);
        setDimNeighbors(d.id);
      });

    svg.on("click", () => {
      setSelectedId(null);
      setDimNeighbors(null);
    });

    simulation.on("tick", () => {
      linkSel.each(function (d) {
        const s = d.source as SimNode;
        const t = d.target as SimNode;
        if (s.x == null || s.y == null || t.x == null || t.y == null) return;
        const rs = nodeRadius(s, degreeFor(s.id, pairs));
        const rt = nodeRadius(t, degreeFor(t.id, pairs));
        const { x1, y1, x2, y2 } = shortenLine(s.x, s.y, t.x, t.y, rs + 2, rt + 2);
        d3.select(this).attr("x1", x1).attr("y1", y1).attr("x2", x2).attr("y2", y2);
      });
      linkLabelSel.attr("x", (d) => {
        const s = d.source as SimNode;
        const t = d.target as SimNode;
        return ((s.x ?? 0) + (t.x ?? 0)) / 2;
      }).attr("y", (d) => {
        const s = d.source as SimNode;
        const t = d.target as SimNode;
        return ((s.y ?? 0) + (t.y ?? 0)) / 2 - 5;
      });
      nodeG.attr("transform", (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
    });

    let simulationEndCount = 0;
    simulation.on("end", () => {
      if (cancelled) return;
      simulationEndCount++;
      if (simulationEndCount !== 1) return;
      const svg = svgRef.current;
      const zoom = zoomRef.current;
      if (!svg || !zoom) return;
      const vw = svg.clientWidth || width;
      const vh = svg.clientHeight || height;
      const t = computeFitTransform(simNodes, pairs, vw, vh);
      if (!t) return;
      d3.select(svg).interrupt().transition().duration(320).call(zoom.transform, t);
    });

    apiRef.current = { setHighlight: setDimNeighbors };
    if (selectedIdRef.current && idSet.has(selectedIdRef.current)) {
      setDimNeighbors(selectedIdRef.current);
    }

    return () => {
      cancelled = true;
      simulation.stop();
      simRef.current = null;
      gRef.current = null;
      zoomRef.current = null;
      apiRef.current = null;
    };
  }, [visibleEntities, visibleRelations, layoutNonce, traverseSet, onStartEntityChange, idSet]);

  /** Update force center when the container size changes; refit only if the user has not adjusted zoom/pan. */
  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;
    const wrapEl = wrapRef.current;
    const br = wrapEl?.getBoundingClientRect();
    let w = Math.floor(br?.width ?? 0);
    let h = Math.floor(br?.height ?? 0);
    if (w < 40 || h < 40) {
      w = size.w;
      h = size.h;
    }
    if (w < 40 || h < 40) return;
    sim.force("center", d3.forceCenter(w / 2, h / 2));
    const tid = window.setTimeout(() => {
      if (userViewportLockRef.current) return;
      fitToNodesRef.current(false);
    }, 120);
    return () => clearTimeout(tid);
  }, [size.w, size.h]);

  useEffect(() => {
    apiRef.current?.setHighlight(selectedId);
  }, [selectedId]);

  function toggleEntityType(t: string) {
    setDisabledEntityTypes((prev) => {
      const n = new Set(prev);
      if (n.has(t)) n.delete(t);
      else {
        n.add(t);
        const stillOn = entityTypesInData.filter((et) => !n.has(et)).length;
        if (stillOn === 0) n.delete(t);
      }
      return n;
    });
  }

  function toggleRelType(t: string) {
    setDisabledRelationTypes((prev) => {
      const n = new Set(prev);
      if (n.has(t)) n.delete(t);
      else {
        n.add(t);
        const stillOn = relationTypesInData.filter((rt) => !n.has(rt)).length;
        if (stillOn === 0) n.delete(t);
      }
      return n;
    });
  }

  if (entities.length === 0) {
    return (
      <div className="flex min-h-[220px] flex-col items-center justify-center rounded-lg border border-dashed border-border2 bg-bg2/60 px-4 py-8 text-center">
        <p className="text-[13px] font-medium text-muted">No entities yet</p>
        <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-subtle">
          Ingest text to extract a graph. The diagram will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border pb-2">
        <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Entity type</span>
        <div className="flex flex-wrap gap-1">
          {entityTypesInData.map((t) => {
            const on = !disabledEntityTypes.has(t);
            const pal = entityColors(t);
            return (
              <button
                key={t}
                type="button"
                onClick={() => toggleEntityType(t)}
                className={clsx(
                  "rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors",
                  on ? "opacity-100" : "opacity-40",
                )}
                style={{ background: pal.bg, color: pal.col, borderColor: pal.border }}
              >
                {t}
              </button>
            );
          })}
        </div>
        <span className="mx-1 hidden h-4 w-px bg-border sm:inline" />
        <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Relations</span>
        <div className="flex flex-wrap gap-1">
          {relationTypesInData.map((t) => {
            const on = !disabledRelationTypes.has(t);
            const col = relationEdgeColor(t);
            return (
              <button
                key={t}
                type="button"
                onClick={() => toggleRelType(t)}
                className={clsx(
                  "inline-flex items-center gap-1 rounded-full border border-border bg-bg px-2 py-0.5 text-[10px] font-medium",
                  on ? "opacity-100" : "opacity-40",
                )}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: col }} />
                {t.replace(/_/g, " ")}
              </button>
            );
          })}
        </div>
        <input
          type="search"
          value={graphSearch}
          onChange={(e) => setGraphSearch(e.target.value)}
          placeholder="Search entity…"
          className="ml-auto h-7 w-[160px] rounded-lg border border-border2 bg-bg px-2 text-[12px] outline-none focus:border-[#888]"
        />
        <button
          type="button"
          title="Legend"
          onClick={() => setLegendOpen((v) => !v)}
          className={clsx(
            "flex h-7 w-7 items-center justify-center rounded-lg border border-border2 text-muted hover:bg-bg2",
            legendOpen && "border-[#888] bg-bg2",
          )}
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden>
            <circle cx="3" cy="3" r="2" fill="currentColor" opacity="0.7" />
            <circle cx="3" cy="8" r="2" fill="currentColor" opacity="0.5" />
            <line x1="6.5" y1="3" x2="12" y2="3" stroke="currentColor" strokeWidth="1" />
            <line x1="6.5" y1="8" x2="12" y2="8" stroke="currentColor" strokeWidth="1" />
          </svg>
        </button>
        <button
          type="button"
          title="Fit to screen"
          onClick={() => {
            userViewportLockRef.current = false;
            fitToNodes();
          }}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-border2 text-muted hover:bg-bg2"
        >
          ⧉
        </button>
        <button
          type="button"
          title="Restart layout"
          onClick={() => setLayoutNonce((n) => n + 1)}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-border2 text-muted hover:bg-bg2"
        >
          ↻
        </button>
      </div>

      {legendOpen ? (
        <div className="rounded-lg border border-border bg-bg px-3 py-2 text-[10px] text-subtle">
          <div className="mb-1 font-medium text-muted">Trust border</div>
          <div className="flex flex-wrap gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full border-2 border-[#639922]" /> active
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full border-2 border-dashed border-[#ba7517]" /> stale
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full border-2 border-[#a32d2d]" /> disputed
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full border-2 border-dashed border-[#a32d2d]" /> weak
            </span>
          </div>
          <div className="mt-2 text-[10px] text-subtle">
            Outer ring dash = entity confidence. Edge width = relation confidence. Traverse path thickens matching edges.
          </div>
        </div>
      ) : null}

      <div className="flex min-h-0 w-full min-w-0 flex-1 gap-0 rounded-[12px] border border-border bg-bg3">
        <div
          ref={wrapRef}
          className="relative min-h-0 w-0 min-w-0 flex-1 overflow-hidden"
          style={{ minHeight: "min(68vh, 640px)" }}
        >
          <svg
            ref={svgRef}
            className="absolute inset-0 block h-full w-full min-h-0 min-w-0 cursor-grab touch-none active:cursor-grabbing"
          />
          <div className="pointer-events-none absolute left-2 top-2 rounded-md border border-border bg-bg px-2 py-1 text-[10px] text-subtle">
            <span className="font-medium text-ink">{visibleEntities.length}</span> nodes ·{" "}
            <span className="font-medium text-ink">{visibleRelations.length}</span> edges
            {traversePathEdges && traversePathEdges.length > 0 ? (
              <span className="ml-2 text-accent"> · {traversePathEdges.length} in path</span>
            ) : null}
          </div>
          <div className="absolute bottom-2 right-2 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => {
                userViewportLockRef.current = true;
                const z = zoomRef.current;
                const svg = svgRef.current;
                if (!z || !svg) return;
                d3.select(svg).interrupt().transition().call(z.scaleBy, 1.25);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-bg text-[14px] text-muted hover:bg-bg2"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => {
                userViewportLockRef.current = true;
                const z = zoomRef.current;
                const svg = svgRef.current;
                if (!z || !svg) return;
                d3.select(svg).interrupt().transition().call(z.scaleBy, 0.8);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-bg text-[14px] text-muted hover:bg-bg2"
            >
              −
            </button>
          </div>
        </div>

        <aside
          className={clsx(
            "flex w-[290px] shrink-0 flex-col border-l border-border bg-bg",
            !selectedEntity && "text-subtle",
          )}
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">Entity details</span>
            {selectedEntity ? (
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="text-lg leading-none text-muted hover:text-ink"
                aria-label="Close"
              >
                ×
              </button>
            ) : null}
          </div>
          {!selectedEntity ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-[12px]">
              <div className="rounded-lg border border-border bg-bg2 p-2 text-muted">
                <svg width="18" height="18" viewBox="0 0 16 16" fill="none" className="mx-auto">
                  <circle cx="4" cy="8" r="2" stroke="currentColor" strokeWidth="1" />
                  <circle cx="12" cy="4" r="2" stroke="currentColor" strokeWidth="1" />
                  <circle cx="12" cy="12" r="2" stroke="currentColor" strokeWidth="1" />
                </svg>
              </div>
              Click a node to inspect it
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto px-3 py-3 text-[12px]">
              {(() => {
                const d = selectedEntity;
                const pal = entityColors(d.entity_type || "entity");
                const ts = trustStroke(d.state || "active");
                return (
                  <>
                    <div className="mb-3 flex items-start gap-2">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2"
                        style={{ background: pal.bg, borderColor: pal.col }}
                      >
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: pal.col }} />
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-ink">{d.name}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{ background: pal.bg, color: pal.col }}
                          >
                            {d.entity_type || "entity"}
                          </span>
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              background: ts.col === "#639922" ? "#eaf3de" : ts.col === "#ba7517" ? "#faeeda" : "#fcebeb",
                              color: ts.col,
                            }}
              >
                            {d.state || "active"}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="mb-3 border-b border-border pb-2">
                      <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                        Properties
                      </div>
                      <div className="flex justify-between gap-2 py-1 text-[11px]">
                        <span className="text-subtle">Confidence</span>
                        <span className="font-medium text-ink">{(d.confidence ?? 0).toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between gap-2 py-1 text-[11px]">
                        <span className="text-subtle">Outgoing</span>
                        <span className="font-medium text-ink">{outgoingRels.length}</span>
                      </div>
                      <div className="flex justify-between gap-2 py-1 text-[11px]">
                        <span className="text-subtle">Incoming</span>
                        <span className="font-medium text-ink">{incomingRels.length}</span>
                      </div>
                      <div className="flex justify-between gap-2 py-1 font-mono text-[10px] text-subtle">
                        <span>ID</span>
                        <span className="truncate text-right">{d.id}</span>
                      </div>
                    </div>
                    {d.description ? (
                      <div className="mb-3">
                        <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                          Description / excerpt
                        </div>
                        <div className="rounded-md border border-border bg-bg2 px-2 py-1.5 text-[11px] leading-relaxed text-muted">
                          {d.description}
                        </div>
                      </div>
                    ) : null}
                    <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                      Outgoing relations
                    </div>
                    <ul className="mb-3 space-y-1">
                      {outgoingRels.length === 0 ? (
                        <li className="text-[11px] text-subtle">None</li>
                      ) : (
                        outgoingRels.map((r) => (
                          <li key={r.id}>
                            <button
                              type="button"
                              onClick={() => {
                                const next = entities.find((e) => e.id === r.to_entity_id);
                                if (next) {
                                  setSelectedId(next.id);
                                  onStartEntityChange(next.name);
                                }
                              }}
                              className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-[11px] hover:bg-bg2"
                            >
                              <span
                                className="shrink-0 rounded px-1 text-[9px] font-medium text-white"
                                style={{ background: relationEdgeColor(r.relation_type) }}
                              >
                                {r.relation_type.replace(/_/g, " ")}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-ink">{r.to_name}</span>
                              <span className="shrink-0 text-subtle">→</span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                    <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                      Incoming relations
                    </div>
                    <ul className="space-y-1">
                      {incomingRels.length === 0 ? (
                        <li className="text-[11px] text-subtle">None</li>
                      ) : (
                        incomingRels.map((r) => (
                          <li key={`in-${r.id}`}>
                            <button
                              type="button"
                              onClick={() => {
                                const next = entities.find((e) => e.id === r.from_entity_id);
                                if (next) {
                                  setSelectedId(next.id);
                                  onStartEntityChange(next.name);
                                }
                              }}
                              className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-[11px] hover:bg-bg2"
                            >
                              <span className="shrink-0 text-subtle">←</span>
                              <span className="min-w-0 flex-1 truncate text-ink">{r.from_name}</span>
                              <span
                                className="shrink-0 rounded px-1 text-[9px] font-medium text-white"
                                style={{ background: relationEdgeColor(r.relation_type) }}
                              >
                                {r.relation_type.replace(/_/g, " ")}
                              </span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  </>
                );
              })()}
            </div>
          )}
        </aside>
      </div>

      {entities.length > GRAPH_CAP ? (
        <p className="text-[10px] text-subtle">
          Visualization uses up to {GRAPH_CAP} entities (by relation count). Open the Entities tab for the full list.
        </p>
      ) : null}

      {tooltip ? (
        <div
          className="pointer-events-none fixed z-[200] max-w-[220px] rounded-lg border border-border bg-bg px-2.5 py-2 text-[11px] shadow-lg"
          style={{
            left: Math.min(tooltip.x + 14, typeof window !== "undefined" ? window.innerWidth - 230 : tooltip.x),
            top: Math.max(tooltip.y - 8, 8),
          }}
        >
          {tooltip.content}
        </div>
      ) : null}
    </div>
  );
}
