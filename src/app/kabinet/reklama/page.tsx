import { Suspense } from "react";
import { connection } from "next/server";
import { AdReportView } from "@/components/panel/AdReportView";
import { SellerShell } from "@/components/seller/SellerShell";
import { parseAdminPeriod } from "@/lib/admin/filters";
import { getTashkentPeriodStartIso } from "@/lib/admin/stats";
import { getAdReport, parseAdLevel } from "@/lib/analytics/ad-report";
import { tSeller } from "@/lib/seller/i18n";
import { requireSeller } from "@/lib/seller/require-seller";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function AdsContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const query = await searchParams;
  const level = parseAdLevel(query.level);
  const period = parseAdminPeriod(
    Array.isArray(query.period) ? query.period[0] : query.period,
  );
  const report = await getAdReport({
    workspaceId: session.workspaceId,
    sinceIso: getTashkentPeriodStartIso(period),
    level,
  });

  return (
    <SellerShell
      active="ads"
      workspaceName={session.workspaceName}
      telegramConnected={session.telegramConnected}
      access={session.access}
      labels={{
        brand: tSeller("seller.brand"),
        overview: tSeller("seller.nav.overview"),
        orders: tSeller("seller.nav.orders"),
        funnels: tSeller("seller.nav.funnels"),
        settings: tSeller("seller.nav.settings"),
        logout: tSeller("seller.nav.logout"),
        telegramDisconnected: tSeller("seller.banner.telegramDisconnected"),
      }}
    >
      <AdReportView
        report={report}
        level={level}
        period={period}
        buildHref={(l, p) => `/kabinet/reklama?level=${l}&period=${p}`}
      />
    </SellerShell>
  );
}

export default function KabinetAdsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <AdsContent searchParams={searchParams} />
    </Suspense>
  );
}
