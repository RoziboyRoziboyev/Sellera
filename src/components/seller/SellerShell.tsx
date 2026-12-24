import {
  AlertTriangle,
  ChartColumn,
  LayoutDashboard,
  Link2,
  Megaphone,
  Package,
  Settings,
} from "lucide-react";
import { tSeller } from "@/lib/seller/i18n";
import { PanelShell } from "@/components/panel/PanelShell";

export interface SellerShellLabels {
  brand: string;
  overview: string;
  orders: string;
  funnels: string;
  connections?: string;
  settings: string;
  logout: string;
  telegramDisconnected: string;
}

export function SellerShell({
  active,
  workspaceName,
  telegramConnected,
  labels,
  children,
}: {
  active: "overview" | "orders" | "ads" | "funnels" | "connections" | "settings";
  workspaceName: string;
  telegramConnected: boolean;
  labels: SellerShellLabels;
  children: React.ReactNode;
}) {
  return (
    <PanelShell
      title={workspaceName}
      subtitle={tSeller("seller.nav.subtitle")}
      navLabel={labels.brand}
      active={active}
      logoutAction="/api/kabinet/logout"
      logoutLabel={labels.logout}
      groups={[
        {
          key: "main",
          items: [
            { key: "overview", href: "/kabinet", label: labels.overview, icon: LayoutDashboard },
            { key: "orders", href: "/kabinet/buyurtmalar", label: labels.orders, icon: Package },
            { key: "ads", href: "/kabinet/reklama", label: tSeller("seller.nav.ads"), icon: ChartColumn },
            { key: "funnels", href: "/kabinet/voronkalar", label: labels.funnels, icon: Megaphone },
            { key: "connections", href: "/kabinet/ulanishlar", label: labels.connections ?? tSeller("seller.nav.connections"), icon: Link2 },
            { key: "settings", href: "/kabinet/sozlamalar", label: labels.settings, icon: Settings },
          ],
        },
      ]}
      banner={
        telegramConnected ? null : (
          <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 lg:px-8">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>{labels.telegramDisconnected}</span>
          </div>
        )
      }
    >
      {children}
    </PanelShell>
  );
}
