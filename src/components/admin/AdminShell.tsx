import Link from "next/link";
import { tAdmin } from "@/lib/admin/i18n";

export type AdminNavKey =
  | "overview"
  | "orders"
  | "sellers"
  | "pilot"
  | "health"
  | "privacy";

interface AdminShellProps {
  activeNav: AdminNavKey;
  adminEmail: string;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  key: AdminNavKey;
  href: string;
  labelKey:
    | "admin.nav.overview"
    | "admin.nav.orders"
    | "admin.nav.sellers"
    | "admin.nav.pilot"
    | "admin.nav.health"
    | "admin.nav.privacy";
}> = [
  { key: "overview", href: "/admin", labelKey: "admin.nav.overview" },
  { key: "orders", href: "/admin/orders", labelKey: "admin.nav.orders" },
  { key: "sellers", href: "/admin/sellers", labelKey: "admin.nav.sellers" },
  { key: "pilot", href: "/admin/pilot", labelKey: "admin.nav.pilot" },
  { key: "health", href: "/admin/health", labelKey: "admin.nav.health" },
  { key: "privacy", href: "/admin/privacy", labelKey: "admin.nav.privacy" },
];

export function AdminShell({
  activeNav,
  adminEmail,
  children,
}: AdminShellProps) {
  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/admin"
              className="text-base font-bold tracking-tight text-slate-900"
            >
              {tAdmin("admin.brand")}
            </Link>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
              {tAdmin("admin.readOnlyBadge")}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <span className="truncate text-xs text-slate-500">
              {adminEmail}
            </span>
            <form method="POST" action="/api/admin/logout">
              <button
                type="submit"
                className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {tAdmin("admin.nav.logout")}
              </button>
            </form>
          </div>
        </div>

        <nav
          aria-label="Admin navigation"
          className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2"
        >
          {NAV_ITEMS.map((item) => {
            const active = item.key === activeNav;
            return (
              <Link
                key={item.key}
                href={item.href}
                className={
                  active
                    ? "shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white"
                    : "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }
              >
                {tAdmin(item.labelKey)}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5">{children}</main>
    </div>
  );
}

export function AdminPageSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="h-7 w-48 animate-pulse rounded bg-slate-200" />
      <div className="mt-4 h-64 animate-pulse rounded-xl bg-slate-200/70" />
    </div>
  );
}
