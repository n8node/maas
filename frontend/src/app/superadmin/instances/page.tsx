import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="All instances"
      description="Cross-tenant instance directory with moderation controls."
      bullets={[
        "Filter by type, status, size, last activity",
        "Open any instance detail without impersonation",
        "Force pause / resume for abuse or maintenance",
        "Stats by memory type (RAG vs Wiki vs Graph, …)",
      ]}
    />
  );
}
