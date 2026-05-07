import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Promo codes"
      description="Create discounts and trials with limits and expiry. Needs promocodes tables and redemption API."
      bullets={[
        "Percent / fixed discount, bonus tokens, trial extension",
        "Max redemptions, validity window, applicable plans",
        "Revenue attribution per code",
      ]}
    />
  );
}
