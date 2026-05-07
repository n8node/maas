/** Pathname (without basePath) → topbar title */
export function superadminTitle(pathname: string): string {
  const map: Record<string, string> = {
    "/superadmin": "Dashboard",
    "/superadmin/alerts": "Alerts",
    "/superadmin/users": "Users",
    "/superadmin/impersonate": "Impersonate",
    "/superadmin/revenue": "Revenue & MRR",
    "/superadmin/tokens": "Tokens & usage",
    "/superadmin/plans": "Plans & pricing",
    "/superadmin/promos": "Promo codes",
    "/superadmin/instances": "All instances",
    "/superadmin/agents": "All agents",
    "/superadmin/workers": "Workers",
    "/superadmin/llm-costs": "LLM costs",
    "/superadmin/flags": "Feature flags",
    "/superadmin/system-prompt": "System prompt",
    "/superadmin/security": "Content & safety",
    "/superadmin/health": "System health",
    "/superadmin/analytics": "Analytics",
  };
  return map[pathname] ?? "Admin";
}
