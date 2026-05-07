import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Tokens & usage"
      description="Manual grants and platform-wide consumption. Integrates with token_balances, usage_log, and admin action log."
      bullets={[
        "Bonus / compensation token grants with required reason",
        "Platform consumption breakdown by period",
        "Margin view: provider cost vs. tokens debited from customers",
      ]}
    />
  );
}
