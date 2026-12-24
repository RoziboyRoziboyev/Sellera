import { cn } from "cn";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ExternalLink } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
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

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {funnels.length === 0 ? (
            <p className="px-4 py-12 text-center text-sm text-slate-600">
              {tSeller("seller.funnels.empty")}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {funnels.map((f) => (
                <li
                  key={f.id}
                  className="flex flex-col gap-3 px-4 py-4 lg:flex-row lg:items-center lg:justify-between lg:px-5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/kabinet/voronkalar/${encodeURIComponent(f.slug)}`}
                        className="text-base font-semibold text-slate-900 underline-offset-4 hover:underline"
                      >
                        {f.productTitle}
                      </Link>
                      <StatusBadge
                        label={tSellerDynamic(`seller.funnelStatuses.${f.status}`)}
                        tone={GENERIC_STATUS_TONE[f.status]}
                      />
                    </div>
                    <p className="mt-1 text-sm text-slate-600">
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {formatMoney(parseDbTiyin(f.priceTiyin))}
                      </span>
                      {" · "}
                      {tSeller("seller.funnels.stats", { visits: f.visits30d, orders: f.orders30d })}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Link
                      href={`/kabinet/voronkalar/${encodeURIComponent(f.slug)}`}
                      className={cn(buttonVariants({ variant: "outline" }), "h-11 flex-1 px-4 lg:h-10")}
                    >
                      {tSeller("seller.funnels.edit")}
                    </Link>
                    {f.status === "active" ? (
                      <Link
                        href={`/shop/${f.slug}`}
                        target="_blank"
                        rel="noopener"
                        className={cn(buttonVariants({ variant: "outline" }), "h-11 flex-1 px-4 lg:h-10")}
                      >
                        {tSeller("seller.funnels.openLanding")}
                        <ExternalLink aria-hidden="true" className="size-4" />
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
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
