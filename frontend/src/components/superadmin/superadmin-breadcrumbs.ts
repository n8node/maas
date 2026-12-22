/** Pathname (without basePath) → topbar title */
export function superadminTitle(pathname: string): string {
  if (pathname.startsWith("/superadmin/users/") && pathname !== "/superadmin/users") {
    return "User detail";
  }
  const map: Record<string, string> = {
    "/superadmin": "Dashboard",
    "/superadmin/alerts": "Alerts",
    "/superadmin/users": "Users",
    "/superadmin/impersonate": "Impersonate",
    "/superadmin/revenue": "Revenue & MRR",
    "/superadmin/tokens": "Tokens & usage",
    "/superadmin/plans": "Plans & pricing",
    "/superadmin/organizations": "Organizations",
    "/superadmin/packages": "Token packages",
    "/superadmin/promos": "Promo codes",
    "/superadmin/support-tickets": "Support tickets",
    "/superadmin/telegram-bot": "Telegram bot",
    "/superadmin/instances": "All instances",
    "/superadmin/agents": "All agents",
    "/superadmin/workers": "Workers",
    "/superadmin/llm-platform": "LLM gateway",
    "/superadmin/email-settings": "Email settings",
    "/superadmin/flags": "Feature flags",
    "/superadmin/storage": "Object storage",
    "/superadmin/system-prompt": "System prompt",
    "/superadmin/help": "Page help",
    "/superadmin/security": "Content & safety",
    "/superadmin/health": "System health",
    "/superadmin/analytics": "Analytics",
    "/superadmin/audit-log": "Audit log",
  };
  return map[pathname] ?? "Admin";
}
