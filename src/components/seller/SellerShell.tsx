import Link from "next/link";
import {
  ChartColumn,
  KeyRound,
  House,
  Link2,
  Megaphone,
  Package,
  Settings,
} from "lucide-react";
import { getTelegramContactUrl } from "@/config/site";
import { getAccessBannerState, type WorkspaceAccess } from "@/lib/access";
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

function AccessBanner({
  access,
  workspaceName,
}: {
  access: WorkspaceAccess;
  workspaceName: string;
}) {
  const { state, warning } = getAccessBannerState(access);
  if (state.status === "unlimited") return null;
  // To'lagan sotuvchini oxirgi haftagacha bezovta qilmaymiz
  if (state.status === "active" && !access.isTrial && state.daysLeft > 7) return null;

  const isBlocked = state.status === "blocked";
  const text = warning
    ? tSeller(access.isTrial ? "seller.access.trialDeadline" : "seller.access.paidDeadline", {
        time: warning.time,
      })
    : isBlocked
    ? tSeller("seller.access.blocked")
    : state.status === "expired"
      ? tSeller(access.isTrial ? "seller.access.trialExpired" : "seller.access.paidExpired")
      : tSeller(access.isTrial ? "seller.access.trialLeft" : "seller.access.paidLeft", {
          days: state.daysLeft,
        });
  const tone =
    warning?.today
      ? "border-red-200 bg-red-50 text-red-900"
      : warning
        ? "border-amber-200 bg-amber-50 text-amber-950"
        : state.status === "active"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : "border-red-200 bg-red-50 text-red-900";

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 text-sm lg:px-8 ${tone}`}
    >
      <span>
        {text}
        {warning && (
          <strong className="block">
            {tSeller(warning.urgent ? "seller.access.lastHour" : "seller.access.adWarning")}
          </strong>
        )}
      </span>
      <a
        href={getTelegramContactUrl(
          tSeller(isBlocked ? "seller.access.contactPrefill" : "seller.access.planPrefill", {
            shop: workspaceName,
          }),
        )}
        target="_blank"
        rel="noopener"
        className="font-semibold underline underline-offset-2"
      >
        {tSeller(isBlocked ? "seller.access.contact" : "seller.access.choosePlan")}
      </a>
    </div>
  );
}

export function SellerShell({
  active,
  workspaceName,
  telegramConnected,
  access,
  operator = false,
  labels,
  children,
}: {
  active: "overview" | "orders" | "ads" | "funnels" | "connections" | "settings";
  workspaceName: string;
  telegramConnected: boolean;
  access: WorkspaceAccess;
  /** Operator menyusi: faqat buyurtmalar va parol */
  operator?: boolean;
  labels: SellerShellLabels;
  children: React.ReactNode;
}) {
  return (
    <PanelShell
      title={workspaceName}
      subtitle={tSeller("seller.nav.subtitle")}
      navLabel={labels.brand}
      active={active}
      bottomNav
      mobileActive={active === "connections" ? "settings" : active}
      logoutAction="/api/kabinet/logout"
      logoutLabel={labels.logout}
      groups={[
        {
          key: "main",
          items: operator ? [
            { key: "orders", href: "/kabinet/buyurtmalar", label: labels.orders, icon: Package },
            { key: "password", href: "/kabinet/parol", label: tSeller("seller.nav.password"), icon: KeyRound },
          ] : [
            { key: "overview", href: "/kabinet", label: labels.overview, icon: House },
            { key: "orders", href: "/kabinet/buyurtmalar", label: labels.orders, icon: Package },
            { key: "ads", href: "/kabinet/reklama", label: tSeller("seller.nav.ads"), icon: ChartColumn },
            { key: "funnels", href: "/kabinet/voronkalar", label: labels.funnels, icon: Megaphone },
            { key: "connections", href: "/kabinet/ulanishlar", label: labels.connections ?? tSeller("seller.nav.connections"), icon: Link2, desktopOnly: true },
            { key: "settings", href: "/kabinet/sozlamalar", label: labels.settings, icon: Settings },
          ],
        },
      ]}
      banner={operator ? null : (
        <>
          <AccessBanner access={access} workspaceName={workspaceName} />
          {telegramConnected || active !== "overview" ? null : (
            <div className="border-b border-slate-200 bg-slate-100 px-4 py-2.5 text-sm text-slate-700 lg:px-8">
              {labels.telegramDisconnected}{" "}
              <Link
                href="/kabinet/ulanishlar"
                className="font-medium whitespace-nowrap underline underline-offset-2"
              >
                {tSeller("seller.banner.telegramConnectLink")}
              </Link>
            </div>
          )}
        </>
      )}
    >
      {children}
    </PanelShell>
  );
}
