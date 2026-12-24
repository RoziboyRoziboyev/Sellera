import {
  Activity,
  FlaskConical,
  ChartColumn,
  LayoutDashboard,
  Package,
  ShieldCheck,
  Store,
} from "lucide-react";
import { PanelShell, type PanelNavGroup } from "@/components/panel/PanelShell";
import { tAdmin } from "@/lib/admin/i18n";

export type AdminNavKey =
  | "overview"
  | "orders"
  | "ads"
  | "sellers"
  | "pilot"
  | "health"
  | "privacy";

interface AdminShellProps {
  activeNav: AdminNavKey;
  adminEmail: string;
  children: React.ReactNode;
}

export function AdminShell({
  activeNav,
  adminEmail,
  children,
}: AdminShellProps) {
  const groups: PanelNavGroup[] = [
    {
      key: "sales",
      label: tAdmin("admin.nav.groupSales"),
      items: [
        { key: "overview", href: "/admin", label: tAdmin("admin.nav.overview"), icon: LayoutDashboard },
        { key: "orders", href: "/admin/orders", label: tAdmin("admin.nav.orders"), icon: Package },
        { key: "ads", href: "/admin/reklama", label: tAdmin("admin.nav.ads"), icon: ChartColumn },
        { key: "sellers", href: "/admin/sellers", label: tAdmin("admin.nav.sellers"), icon: Store },
      ],
    },
    {
      key: "control",
      label: tAdmin("admin.nav.groupControl"),
      items: [
        { key: "pilot", href: "/admin/pilot", label: tAdmin("admin.nav.pilot"), icon: FlaskConical },
        { key: "health", href: "/admin/health", label: tAdmin("admin.nav.health"), icon: Activity },
        { key: "privacy", href: "/admin/privacy", label: tAdmin("admin.nav.privacy"), icon: ShieldCheck },
      ],
    },
  ];

  return (
    <PanelShell
      title={tAdmin("admin.brand")}
      subtitle={tAdmin("admin.readOnlyBadge")}
      account={adminEmail}
      navLabel={tAdmin("admin.nav.ariaLabel")}
      groups={groups}
      active={activeNav}
      logoutAction="/api/admin/logout"
      logoutLabel={tAdmin("admin.nav.logout")}
    >
      {children}
    </PanelShell>
  );
}

export function AdminPageSkeleton() {
  return (
    <div className="min-h-dvh bg-slate-50 lg:pl-60">
      <div className="mx-auto max-w-7xl px-4 py-8 lg:px-8">
        <div className="h-7 w-48 animate-pulse rounded bg-slate-200" />
        <div className="mt-6 h-64 animate-pulse rounded-xl bg-slate-200/70" />
      </div>
    </div>
  );
}
