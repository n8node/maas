import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BarChart3,
  Building2,
  Bell,
  Bot,
  Boxes,
  Coins,
  Cpu,
  CreditCard,
  FileText,
  Flag,
  Cloud,
  LayoutDashboard,
  Mail,
  LineChart,
  ScrollText,
  ServerCog,
  ShieldAlert,
  ShieldHalf,
  Sparkles,
  LifeBuoy,
  Send,
  CircleHelp,
  TicketPercent,
  UserRound,
} from "lucide-react";
import type { SVGProps } from "react";

export type SuperadminNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
  badgeTone?: "neutral" | "red" | "yellow";
};

export type SuperadminNavSection = {
  title: string;
  items: SuperadminNavItem[];
};

/** Match structure from design/21-admin.html sidebar */
export function getSuperadminNav(): SuperadminNavSection[] {
  const ico = (Icon: LucideIcon) => Icon;

  return [
    {
      title: "Overview",
      items: [
        { href: "/superadmin", label: "Dashboard", icon: ico(LayoutDashboard) },
        {
          href: "/superadmin/alerts",
          label: "Alerts",
          icon: ico(Bell),
          badge: "—",
          badgeTone: "red",
        },
      ],
    },
    {
      title: "Users",
      items: [
        {
          href: "/superadmin/users",
          label: "Users",
          icon: ico(UserRound),
          badge: "—",
        },
        { href: "/superadmin/impersonate", label: "Impersonate", icon: ico(ShieldHalf) },
      ],
    },
    {
      title: "Billing",
      items: [
        { href: "/superadmin/revenue", label: "Revenue & MRR", icon: ico(LineChart) },
        { href: "/superadmin/tokens", label: "Tokens & usage", icon: ico(Coins) },
        { href: "/superadmin/plans", label: "Plans & pricing", icon: ico(CreditCard) },
        { href: "/superadmin/organizations", label: "Organizations", icon: ico(Building2) },
        { href: "/superadmin/packages", label: "Token packages", icon: ico(Coins) },
        { href: "/superadmin/promos", label: "Promo codes", icon: ico(TicketPercent) },
      ],
    },
    {
      title: "Platform",
      items: [
        {
          href: "/superadmin/support-tickets",
          label: "Support tickets",
          icon: ico(LifeBuoy),
          badge: "—",
        },
        {
          href: "/superadmin/telegram-bot",
          label: "Telegram bot",
          icon: ico(Send),
        },
        {
          href: "/superadmin/instances",
          label: "All instances",
          icon: ico(Boxes),
          badge: "—",
        },
        {
          href: "/superadmin/agents",
          label: "All agents",
          icon: ico(Bot),
          badge: "—",
        },
        {
          href: "/superadmin/workers",
          label: "Workers",
          icon: ico(Cpu),
          badge: "—",
          badgeTone: "yellow",
        },
        { href: "/superadmin/llm-costs", label: "LLM costs", icon: ico(Activity) },
        { href: "/superadmin/llm-platform", label: "LLM gateway", icon: ico(Sparkles) },
        { href: "/superadmin/llm-providers", label: "LLM Providers", icon: ico(Sparkles) },
        { href: "/superadmin/email-settings", label: "Email settings", icon: ico(Mail) },
      ],
    },
    {
      title: "Config",
      items: [
        { href: "/superadmin/flags", label: "Feature flags", icon: ico(Flag) },
        { href: "/superadmin/storage", label: "Object storage (S3)", icon: ico(Cloud) },
        { href: "/superadmin/system-prompt", label: "System prompt", icon: ico(FileText) },
        { href: "/superadmin/help", label: "Page help", icon: ico(CircleHelp) },
        { href: "/superadmin/security", label: "Content & safety", icon: ico(ShieldAlert) },
        { href: "/superadmin/audit-log", label: "Audit log", icon: ico(ScrollText) },
        { href: "/superadmin/health", label: "System health", icon: ico(ServerCog) },
        { href: "/superadmin/analytics", label: "Analytics", icon: ico(BarChart3) },
      ],
    },
  ];
}

export function AdminLogoIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden {...props}>
      <circle cx="4" cy="7" r="2" fill="white" opacity=".9" />
      <circle cx="11" cy="3.5" r="1.4" fill="white" opacity=".6" />
      <circle cx="11" cy="10.5" r="1.4" fill="white" opacity=".6" />
      <line x1="5.8" y1="6.2" x2="9.7" y2="4" stroke="white" strokeWidth=".9" opacity=".55" />
      <line x1="5.8" y1="7.8" x2="9.7" y2="10" stroke="white" strokeWidth=".9" opacity=".55" />
    </svg>
  );
}
