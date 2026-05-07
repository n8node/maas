import { SuperadminComingSoon } from "@/components/superadmin/superadmin-coming-soon";

export default function Page() {
  return (
    <SuperadminComingSoon
      title="Users"
      description="Directory of all accounts with filters and actions. Requires admin user APIs and audit logging."
      bullets={[
        "Search and filters: plan, registration date, status",
        "User detail: instances, agents, token usage, payments",
        "Block / unblock, manual plan change, password reset, verification email",
        "Impersonate with session banner (see Impersonate)",
        "GDPR delete with cascading data removal",
      ]}
    />
  );
}
