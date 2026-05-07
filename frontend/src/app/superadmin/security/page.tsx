import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Content & safety"
      description="Registration abuse controls and audit of sensitive agent operations."
      bullets={[
        "Domain and email blocklist at signup",
        "Suspicious-activity flags: token spikes, bulk ingest",
        "Platform-wide log of self-editing tool actions (actor self_edit)",
      ]}
    />
  );
}
