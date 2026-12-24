import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ExternalLink } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  GENERIC_STATUS_TONE,
  StatusBadge,
} from "@/components/panel/StatusBadge";
import { PageHeader } from "@/components/panel/PanelParts";
import { SellerShell } from "@/components/seller/SellerShell";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getMaxActiveFunnels } from "@/lib/seller/editor-queries";
import { getSellerFunnels } from "@/lib/seller/queries";
import { requireSeller } from "@/lib/seller/require-seller";

async function FunnelsContent() {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const [funnels, maxActive] = await Promise.all([
    getSellerFunnels(session.workspaceId),
    getMaxActiveFunnels(session.access.plan),
  ]);

  return (
    <SellerShell
      active="funnels"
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
      <div className="space-y-4">
        <PageHeader
          title={tSeller("seller.funnels.title")}
          description={
            maxActive === null
              ? tSeller("seller.funnels.subtitle")
              : tSeller("seller.funnels.usage", {
                  max: maxActive,
                  used: funnels.filter((f) => f.status === "active").length,
                })
          }
        >
          <Link
            href="/kabinet/voronkalar/yangi"
            className="inline-flex h-10 items-center justify-center rounded-lg bg-emerald-700 px-4 text-sm font-medium text-white hover:bg-emerald-800"
          >
            {tSeller("seller.funnels.newButton")}
          </Link>
        </PageHeader>

        <Card>
          <CardContent>
            {funnels.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                {tSeller("seller.funnels.empty")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-3">
                        {tSeller("seller.funnels.columns.title")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.funnels.columns.slug")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.funnels.columns.status")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.funnels.columns.price")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.funnels.columns.visits")}
                      </th>
                      <th className="py-2 pr-3">
                        {tSeller("seller.funnels.columns.orders")}
                      </th>
                      <th className="py-2">
                        {tSeller("seller.funnels.columns.link")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {funnels.map((f) => (
                      <tr key={f.id} className="border-b border-slate-100">
                        <td className="py-2.5 pr-3 font-medium">
                          <Link
                            href={`/kabinet/voronkalar/${encodeURIComponent(f.slug)}`}
                            className="text-emerald-800 underline-offset-2 hover:underline"
                          >
                            {f.productTitle}
                          </Link>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          /shop/{f.slug}
                        </td>
                        <td className="py-2.5 pr-3 text-xs">
                          <StatusBadge
                            label={tSellerDynamic(`seller.funnelStatuses.${f.status}`)}
                            tone={GENERIC_STATUS_TONE[f.status]}
                          />
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {formatMoney(parseDbTiyin(f.priceTiyin))}
                        </td>
                        <td className="py-2.5 pr-3">{f.visits30d}</td>
                        <td className="py-2.5 pr-3">{f.orders30d}</td>
                        <td className="py-2.5">
                          <span className="flex items-center gap-4 whitespace-nowrap">
                            <Link
                              href={`/kabinet/voronkalar/${encodeURIComponent(f.slug)}`}
                              className="text-emerald-700 hover:underline"
                            >
                              {tSeller("seller.funnels.edit")}
                            </Link>
                            {f.status === "active" ? (
                              <Link
                                href={`/shop/${f.slug}`}
                                target="_blank"
                                rel="noopener"
                                className="inline-flex items-center gap-1 text-emerald-700 hover:underline"
                              >
                                {tSeller("seller.funnels.openLanding")}
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </SellerShell>
  );
}

export default function KabinetFunnelsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <FunnelsContent />
    </Suspense>
  );
}
