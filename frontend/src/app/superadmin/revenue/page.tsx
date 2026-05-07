import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Revenue & MRR"
      description="Financial overview: MRR, ARR, churn, revenue by plan. Connect subscriptions and payments analytics."
      bullets={[
        "Dashboard KPIs with period comparison",
        "Revenue by plan and token packages",
        "Global payment history with export",
      ]}
    />
  );
}
