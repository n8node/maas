import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="System health"
      description="Dependency checks: PostgreSQL, object storage, language-model API reachability, worker heartbeats."
      bullets={[
        "Per-service status and latency",
        "Aligned with expanded GET /health on the API",
        "Export not required for MVP health view",
      ]}
    />
  );
}
