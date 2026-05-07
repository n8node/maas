import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="LLM costs"
      description="Spend visibility from usage_log and provider pricing. Vendor names stay internal; operator-facing labels only."
      bullets={[
        "Totals and averages per active user",
        "Breakdown by model and by operation (extraction, embedding, synthesis, …)",
        "Feeds LLM margin on the main dashboard",
      ]}
    />
  );
}
