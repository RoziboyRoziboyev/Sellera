import Link from "next/link";
import { PageHeader, Panel, PeriodTabs } from "@/components/panel/PanelParts";
import { ADMIN_PERIODS, type AdminPeriod } from "@/lib/admin/filters";
import {
  AD_LEVELS,
  confirmedPct,
  deliveredPct,
  type AdLevel,
  type AdReport,
  type AdReportCounts,
} from "@/lib/analytics/ad-report";
import { format as formatMoney } from "@/lib/money";
import { AdCosts } from "./AdCosts";
import { getSellerMessages, tSeller, tSellerDynamic } from "@/lib/seller/i18n";

const NUMBER = "px-3 py-3 text-right tabular-nums whitespace-nowrap";
const HEAD = "px-3 py-2 text-right font-medium whitespace-nowrap";

function pct(value: number | null): string {
  return value === null ? "—" : `${value}%`;
}

function CountCells({ counts }: { counts: AdReportCounts }) {
  return (
    <>
      <td className={NUMBER}>{counts.leads}</td>
      <td className={NUMBER}>
        {counts.confirmed}{" "}
        <span className="text-xs text-slate-500">{pct(confirmedPct(counts))}</span>
      </td>
      <td className={`${NUMBER} font-semibold text-emerald-700`}>
        {counts.delivered}
      </td>
      <td className={NUMBER}>{counts.returned}</td>
      <td className={NUMBER}>{counts.cancelled}</td>
      <td className={NUMBER}>{pct(deliveredPct(counts))}</td>
      <td className={`${NUMBER} pr-5`}>{formatMoney(counts.deliveredTiyin)}</td>
    </>
  );
}

export function AdReportView({
  report,
  level,
  period,
  buildHref,
  children,
}: {
  report: AdReport | null;
  level: AdLevel;
  period: AdminPeriod;
  buildHref: (level: AdLevel, period: AdminPeriod) => string;
  children?: React.ReactNode;
}) {
  const hasUnmarked = report?.lines.some((line) => line.name === null) ?? false;
  return (
    <div className="space-y-4 lg:space-y-6">
      <PageHeader
        title={tSeller("seller.ads.title")}
        description={tSeller("seller.ads.subtitle")}
      >
        <PeriodTabs
          items={ADMIN_PERIODS.map((p) => ({
            key: p,
            href: buildHref(level, p),
            label: tSellerDynamic(`seller.periods.${p}`),
            active: p === period,
          }))}
        />
      </PageHeader>
      {children}
      <PeriodTabs
        items={AD_LEVELS.map((l) => ({
          key: l,
          href: buildHref(l, period),
          label: tSellerDynamic(`seller.ads.levels.${l}`),
          active: l === level,
        }))}
      />
      {report && report.lines.length > 0 && (
        <AdCosts
          key={buildHref(level, period)}
          labels={getSellerMessages().ads.costs}
          rows={[
            { ...report.total, key: "total", name: tSeller("seller.ads.total") },
            ...report.lines.map((line) => ({
              ...line,
              name: (line.name ?? tSeller("seller.ads.unmarked")) +
                (line.key.startsWith("id:") ? " · " + line.key.slice(3) : ""),
            })),
          ]}
        />
      )}
      <Panel flush>
        {!report || report.lines.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-500">
            {tSeller(report ? "seller.ads.empty" : "seller.ads.tooMany")}
          </p>
        ) : (
          <>
          <ul className="divide-y divide-slate-100 md:hidden" data-testid="ad-report-list">
            {[...report.lines, { ...report.total, key: "total", name: tSeller("seller.ads.total") }].map(
              (line) => (
                <li key={line.key} className="px-4 py-4">
                  <p className="font-semibold break-words text-slate-900">
                    {line.name ?? tSeller("seller.ads.unmarked")}
                  </p>
                  <dl className="mt-2 grid grid-cols-4 gap-2 text-sm">
                    {(["leads", "confirmed", "delivered", "returned"] as const).map((key) => (
                      <div key={key}>
                        <dt className="text-xs text-slate-600">{tSeller(`seller.ads.columns.${key}`)}</dt>
                        <dd
                          className={`mt-0.5 text-base font-semibold tabular-nums ${
                            key === "delivered" ? "text-emerald-700" : "text-slate-900"
                          }`}
                        >
                          {line[key]}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-sm text-slate-600">
                    {tSeller("seller.ads.columns.amount")}: {formatMoney(line.deliveredTiyin)}
                  </p>
                </li>
              ),
            )}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm" data-testid="ad-report">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-3 pl-5 font-medium">
                    {tSeller("seller.ads.columns.name")}
                  </th>
                  <th className={HEAD}>{tSeller("seller.ads.columns.leads")}</th>
                  <th className={HEAD}>{tSeller("seller.ads.columns.confirmed")}</th>
                  <th className={HEAD}>{tSeller("seller.ads.columns.delivered")}</th>
                  <th className={HEAD}>{tSeller("seller.ads.columns.returned")}</th>
                  <th className={HEAD}>{tSeller("seller.ads.columns.cancelled")}</th>
                  <th className={HEAD}>{tSeller("seller.ads.columns.deliveredPct")}</th>
                  <th className={`${HEAD} pr-5`}>{tSeller("seller.ads.columns.amount")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.lines.map((line) => (
                  <tr key={line.key} className="hover:bg-slate-50">
                    <td className="max-w-72 min-w-44 py-3 pr-3 pl-5 font-medium break-words text-slate-900">
                      {line.name ?? (
                        <span className="text-slate-500">
                          {tSeller("seller.ads.unmarked")}
                        </span>
                      )}
                    </td>
                    <CountCells counts={line} />
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold">
                <tr>
                  <td className="py-3 pr-3 pl-5">{tSeller("seller.ads.total")}</td>
                  <CountCells counts={report.total} />
                </tr>
              </tfoot>
            </table>
          </div>
          </>
        )}
      </Panel>
      <div className="space-y-1 text-sm text-slate-500">
        <p>{tSeller("seller.ads.hint")}</p>
        {hasUnmarked ? <p>{tSeller("seller.ads.setup")}</p> : null}
      </div>
    </div>
  );
}

export function ShopTabs({
  shops,
  active,
  buildHref,
}: {
  shops: Array<{ slug: string; name: string }>;
  active: string;
  buildHref: (slug: string) => string;
}) {
  return (
    <nav aria-label={tSeller("seller.ads.shop")} className="flex flex-wrap gap-2">
      {shops.map((shop) => (
        <Link
          key={shop.slug}
          href={buildHref(shop.slug)}
          aria-current={shop.slug === active ? "true" : undefined}
          className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
            shop.slug === active
              ? "border-emerald-700 bg-emerald-50 text-emerald-800"
              : "border-slate-200 bg-white text-slate-600 hover:text-slate-900"
          }`}
        >
          {shop.name}
        </Link>
      ))}
    </nav>
  );
}
