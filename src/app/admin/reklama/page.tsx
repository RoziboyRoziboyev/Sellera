import { Suspense } from "react";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { AdReportView, ShopTabs } from "@/components/panel/AdReportView";
import { parseAdminPeriod } from "@/lib/admin/filters";
import { getAdminSellers } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";
import { getTashkentPeriodStartIso } from "@/lib/admin/stats";
import { getAdReport, parseAdLevel } from "@/lib/analytics/ad-report";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function AdsContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const query = await searchParams;
  const level = parseAdLevel(query.level);
  const period = parseAdminPeriod(
    Array.isArray(query.period) ? query.period[0] : query.period,
  );
  const shops = await getAdminSellers();
  const shop = shops.find((item) => item.slug === query.seller) ?? shops[0];
  const report = shop
    ? await getAdReport({
        workspaceId: shop.id,
        sinceIso: getTashkentPeriodStartIso(period),
        level,
      })
    : { lines: [], total: { leads: 0, confirmed: 0, delivered: 0, returned: 0, cancelled: 0, deliveredTiyin: 0n } };
  const href = (slug: string, l: string, p: string) =>
    `/admin/reklama?seller=${encodeURIComponent(slug)}&level=${l}&period=${p}`;

  return (
    <AdminShell activeNav="ads" adminEmail={admin.email}>
      <AdReportView
        report={report}
        level={level}
        period={period}
        buildHref={(l, p) => href(shop?.slug ?? "", l, p)}
      >
        <ShopTabs
          shops={shops}
          active={shop?.slug ?? ""}
          buildHref={(slug) => href(slug, level, period)}
        />
      </AdReportView>
    </AdminShell>
  );
}

export default function AdminAdsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <AdsContent searchParams={searchParams} />
    </Suspense>
  );
}
