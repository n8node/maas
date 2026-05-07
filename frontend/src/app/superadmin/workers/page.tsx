import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Workers"
      description="Queue depth, latency, and failure handling for background jobs."
      bullets={[
        "Live status: pending / processing / failed",
        "Retry selected or all failed jobs",
        "Links to task rows and instance context",
      ]}
    />
  );
}
