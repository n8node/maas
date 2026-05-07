import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Feature flags"
      description="Toggle memory types and product features globally or per user cohort."
      bullets={[
        "Kill-switch a memory type under incident",
        "Gradual rollout per plan or allowlist",
        "Maintenance mode banner with custom message",
      ]}
    />
  );
}
