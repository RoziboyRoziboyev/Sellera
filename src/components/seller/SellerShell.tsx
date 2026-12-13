import Link from "next/link";
import { AlertTriangle, LogOut, Store } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface SellerShellLabels {
  brand: string;
  overview: string;
  orders: string;
  funnels: string;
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
  active: "overview" | "orders" | "funnels" | "settings";
  workspaceName: string;
  telegramConnected: boolean;
  labels: SellerShellLabels;
  children: React.ReactNode;
}) {
  const navItems: {
    key: "overview" | "orders" | "funnels" | "settings";
    href: string;
    label: string;
  }[] = [
    { key: "overview", href: "/kabinet", label: labels.overview },
    { key: "orders", href: "/kabinet/buyurtmalar", label: labels.orders },
    { key: "funnels", href: "/kabinet/voronkalar", label: labels.funnels },
    { key: "settings", href: "/kabinet/sozlamalar", label: labels.settings },
  ];

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <Store className="h-5 w-5 shrink-0 text-emerald-600" />
            <div className="truncate">
              <p className="text-sm font-semibold text-slate-900 truncate">
                {workspaceName}
              </p>
              <p className="text-xs text-slate-500 truncate">{labels.brand}</p>
            </div>
          </div>

          <form action="/api/kabinet/logout" method="POST">
            <Button type="submit" variant="outline" size="sm">
              <LogOut className="mr-1.5 h-4 w-4" />
              {labels.logout}
            </Button>
          </form>
        </div>

        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2">
          {navItems.map((item) => {
            const isActive = item.key === active;
            return (
              <Link
                key={item.key}
                href={item.href}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-emerald-50 text-emerald-700"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {!telegramConnected && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          <div className="mx-auto flex max-w-6xl items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{labels.telegramDisconnected}</span>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        {children}
      </main>
    </div>
  );
}
