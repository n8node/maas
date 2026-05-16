import Link from "next/link";

export default function AgentsContextDocsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-6 py-10">
      <p className="text-[12px] text-muted">
        <Link href="/docs" className="text-accent hover:underline">
          API docs
        </Link>
        <span className="mx-1 text-border">›</span>
        <Link href="/agents" className="text-accent hover:underline">
          Agents
        </Link>
        <span className="mx-1 text-border">›</span>
        Docs
      </p>
      <h1 className="text-[20px] font-medium text-ink">Agent context and snapshots</h1>
      <p className="text-[13px] leading-relaxed text-subtle">
        Mnemoniqa agents combine several memory instances. For integrations that assemble their own prompts, the
        platform exposes a <span className="font-mono text-[12px]">POST /api/v1/agents/:id/context</span> endpoint that
        returns prompt-ready text blocks per enabled layer, plus a combined string. This path does not call a language
        model; it only reads stored rows (working, episodic, RAG, wiki, graph, reflective) according to each layer type.
      </p>

      <section className="space-y-2 rounded-xl border border-border bg-bg p-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">Scoping</h2>
        <p className="text-[13px] leading-relaxed text-subtle">
          Requests must include <span className="font-mono text-[12px]">user_id</span> (end-user scope). Optional{" "}
          <span className="font-mono text-[12px]">session_id</span> narrows working and episodic rows where the schema
          supports it. RAG and wiki layers are filtered by instance plus scope rules on the server (global rows remain
          visible alongside scoped rows).
        </p>
      </section>

      <section className="space-y-2 rounded-xl border border-border bg-bg p-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">Live context vs snapshots</h2>
        <ul className="list-inside list-disc space-y-2 text-[13px] leading-relaxed text-subtle">
          <li>
            <strong className="font-medium text-ink">Live context</strong> always reflects the database at request time.
            Use it when you need the freshest prompt prefix during an active session.
          </li>
          <li>
            <strong className="font-medium text-ink">Snapshots</strong> store the same combined string keyed by agent,
            <span className="font-mono text-[12px]"> user_id</span>, and optional <span className="font-mono text-[12px]">session_id</span>.{" "}
            <span className="font-mono text-[12px]">POST /api/v1/agents/:id/snapshot</span> returns a cached row and can
            reuse it while it is younger than <span className="font-mono text-[12px]">max_age_seconds</span> (default
            freshness window is configured on the client; the server default is five minutes). Use snapshots when you want
            stable inputs across turns, cheaper reads, or version history / rollback.
          </li>
        </ul>
      </section>

      <section className="space-y-2 rounded-xl border border-border bg-bg p-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">Related routes</h2>
        <ul className="space-y-1 font-mono text-[11px] text-ink">
          <li>GET /api/v1/agents/:id/snapshots — list cached rows for the agent</li>
          <li>GET /api/v1/agents/:id/snapshot?user_id=&amp;session_id= — fetch without creating</li>
          <li>GET /api/v1/snapshots/:snapshotId/history — version history</li>
          <li>POST /api/v1/snapshots/:snapshotId/rollback — restore a version</li>
          <li>GET /api/v1/snapshots/:snapshotId/freshness — age check</li>
        </ul>
        <p className="text-[12px] text-subtle">All routes require a dashboard JWT (same as other agent APIs).</p>
      </section>
    </div>
  );
}
