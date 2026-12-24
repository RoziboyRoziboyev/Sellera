import Link from "next/link";
import { LogOut, type LucideIcon } from "lucide-react";

export interface PanelNavItem {
  key: string;
  href: string;
  label: string;
  icon: LucideIcon;
  /** Telefondagi pastki menyuda ko'rinmaydi */
  desktopOnly?: boolean;
}

export interface PanelNavGroup {
  key: string;
  label?: string;
  items: PanelNavItem[];
}

interface PanelShellProps {
  title: string;
  subtitle: string;
  account?: string;
  navLabel: string;
  groups: PanelNavGroup[];
  active: string;
  /** Telefonda menyu ekran pastida turadi (ko'pi bilan 5 ta band) */
  bottomNav?: boolean;
  /** Pastki menyuda qaysi band yonib tursin (sukut: active) */
  mobileActive?: string;
  logoutAction: string;
  logoutLabel: string;
  banner?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Asoschi paneli va sotuvchi kabineti uchun umumiy karkas.
 * Keng ekranda yon menyu, telefonda yuqorida gorizontal menyu — bitta DOM (takroriy matn yo'q).
 */
export function PanelShell({
  title,
  subtitle,
  account,
  navLabel,
  groups,
  active,
  bottomNav = false,
  mobileActive = active,
  logoutAction,
  logoutLabel,
  banner,
  children,
}: PanelShellProps) {
  return (
    <div className="panel-theme min-h-dvh bg-slate-50 text-slate-900 lg:flex">
      <aside className="sticky top-0 z-20 shrink-0 border-b border-slate-200 bg-white lg:flex lg:h-dvh lg:w-60 lg:flex-col lg:border-r lg:border-b-0">
        <div className="flex items-center gap-3 pt-3 pr-32 pb-3 pl-4 lg:px-5 lg:pt-5 lg:pb-4">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-700 text-base font-bold text-white"
          >
            S
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{title}</p>
            <p className="truncate text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>

        <nav
          aria-label={navLabel}
          className={
            bottomNav
              ? "fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:static lg:flex-1 lg:overflow-y-auto lg:border-0 lg:px-3 lg:pt-2 lg:pb-2"
              : "flex gap-1 overflow-x-auto px-3 pb-2 lg:flex-1 lg:flex-col lg:gap-5 lg:overflow-y-auto lg:pt-2"
          }
        >
          {groups.map((group) => (
            <div key={group.key} className={`flex lg:flex-col lg:gap-0.5 ${bottomNav ? "" : "gap-1"}`}>
              {group.label ? (
                <p className="hidden px-3 pb-1 text-xs font-medium text-slate-500 lg:block">
                  {group.label}
                </p>
              ) : null}
              {group.items.map((item) => {
                const isActive = item.key === active;
                const Icon = item.icon;
                if (bottomNav) {
                  const isMobileActive = item.key === mobileActive;
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      aria-current={isActive ? "page" : undefined}
                      className={`h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium lg:h-10 lg:flex-none lg:flex-row lg:justify-start lg:gap-3 lg:rounded-lg lg:px-3 lg:text-sm ${
                        item.desktopOnly ? "hidden lg:flex" : "flex"
                      } ${isMobileActive ? "text-emerald-800" : "text-slate-600"} ${
                        isActive
                          ? "lg:bg-emerald-50 lg:text-emerald-800"
                          : "lg:text-slate-700 lg:hover:bg-slate-100"
                      }`}
                    >
                      <Icon aria-hidden="true" className="size-5 shrink-0" />
                      <span className="max-w-full truncate">{item.label}</span>
                    </Link>
                  );
                }
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors ${
                      isActive
                        ? "bg-emerald-50 text-emerald-800"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <Icon
                      aria-hidden="true"
                      className={`size-4 ${isActive ? "text-emerald-700" : "text-slate-400"}`}
                    />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="absolute top-3 right-3 lg:static lg:border-t lg:border-slate-200 lg:p-3">
          {account ? (
            <p className="hidden truncate px-3 pb-1 text-xs text-slate-500 lg:block">
              {account}
            </p>
          ) : null}
          <form method="POST" action={logoutAction}>
            <button
              type="submit"
              className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <LogOut aria-hidden="true" className="size-4 text-slate-400" />
              {logoutLabel}
            </button>
          </form>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {banner}
        <main className={`mx-auto w-full px-4 pt-5 lg:px-8 lg:py-8 ${
            bottomNav ? "max-w-6xl pb-24" : "max-w-7xl pb-6"
          }`}>
          {children}
        </main>
      </div>
    </div>
  );
}
