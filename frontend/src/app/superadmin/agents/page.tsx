import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="All agents"
      description="Cross-tenant unified-memory agents: layers, usage, and moderation."
      bullets={[
        "Filter by owner, layer types, last query",
        "Pause agent or detach layers for incident response",
        "Ties into billing and usage per agent",
      ]}
    />
  );
}
