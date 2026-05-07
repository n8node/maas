import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Alerts"
      description="Operational and billing alerts for the platform. Backend feeds required before live counts."
      bullets={[
        "User spent more than X tokens in 24h",
        "Subscription ends in N days",
        "Worker backlog / failed jobs threshold",
        "Unusual ingest or API spike (suspicious activity)",
      ]}
    />
  );
}
