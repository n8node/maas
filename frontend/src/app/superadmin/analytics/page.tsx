import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Analytics"
      description="Product analytics: funnel, retention, memory-type popularity, time-to-value, activity heatmaps."
      bullets={[
        "Funnel: signup → first instance → first query",
        "DAU / MAU and cohort retention",
        "Heatmap of activity by hour",
        "Export to CSV for offline analysis",
      ]}
    />
  );
}
