import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Impersonate"
      description="Start a support session as another user. JWT exchange and admin_audit_log on the backend; UI banner uses session storage key mnq_impersonate_email when wired."
      bullets={[
        "POST admin impersonate → short-lived user token",
        "Banner: You are impersonating … / End session",
        "All mutations tagged in audit trail",
      ]}
    />
  );
}
