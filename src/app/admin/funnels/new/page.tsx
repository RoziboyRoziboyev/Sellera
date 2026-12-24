import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { FunnelSettingsForm } from "@/components/admin/FunnelSettingsForm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { adminDb } from "@/lib/db/admin";
import { tAdmin } from "@/lib/admin/i18n";
import { getAdminSellers } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";

interface AdminNewFunnelPageProps {
  searchParams: Promise<{ seller?: string | string[] }>;
}

async function NewFunnelContent({ searchParams }: AdminNewFunnelPageProps) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const query = await searchParams;
  const sellerParam = Array.isArray(query.seller) ? query.seller[0] : query.seller;

  const sellers = await getAdminSellers(adminDb());
  const selected =
    (sellerParam ? sellers.find((s) => s.slug === sellerParam) : undefined) ??
    sellers[0];

  const workspaceChoices = sellers.map((s) => ({
    id: s.id,
    name: s.name,
    slug: s.slug,
    atmosConnected: s.atmos.status === "connected",
  }));

  return (
    <AdminShell activeNav="sellers" adminEmail={admin.email}>
      <div className="mb-3">
        <Link
          href={
            selected
              ? `/admin/sellers/${encodeURIComponent(selected.slug)}`
              : "/admin/sellers"
          }
          className="text-sm font-medium text-emerald-700 hover:underline"
        >
          {tAdmin("admin.funnels.settings.backToSeller")}
        </Link>
      </div>

      <Card className="bg-white">
        <CardHeader>
          <CardTitle className="text-lg">
            <h1>{tAdmin("admin.funnels.new.title")}</h1>
          </CardTitle>
          <p className="text-sm text-slate-500">
            {tAdmin("admin.funnels.new.subtitle")}
          </p>
        </CardHeader>
        <CardContent>
          {workspaceChoices.length === 0 ? (
            <div className="space-y-3 text-sm text-slate-600">
              <p>{tAdmin("admin.sellers.empty")}</p>
              <Link
                href="/admin/sellers/new"
                className="inline-flex h-9 items-center rounded-lg bg-emerald-700 px-3 text-sm font-medium text-white"
              >
                {tAdmin("admin.sellers.newButton")}
              </Link>
            </div>
          ) : (
            <FunnelSettingsForm
              mode="create"
              workspaces={workspaceChoices}
              initial={{
                workspaceId: selected!.id,
                sellerSlug: selected!.slug,
                productName: "",
                mxikCode: "",
                slug: "",
                priceSoum: "199000",
                oldPriceSoum: "",
                deliveryFeeSoum: "0",
                abandonAfterSec: "180",
                codEnabled: true,
                atmosEnabled: false,
                prepayEnabled: false,
                prepayAmountSoum: "50000",
                onlineIncentivePercent: "0",
                offers: [
                  {
                    key: "offer-1",
                    title: "1 dona",
                    quantity: "1",
                    priceSoum: "199000",
                    badge: "",
                    isDefault: true,
                  },
                ],
              }}
              labels={{
                sellerLabel: tAdmin("admin.funnels.new.sellerLabel"),
                selectSeller: tAdmin("admin.funnels.new.selectSeller"),
                productSection: tAdmin("admin.funnels.settings.productSection"),
                productNameLabel: tAdmin("admin.funnels.settings.productNameLabel"),
                mxikLabel: tAdmin("admin.funnels.settings.mxikLabel"),
                mxikHint: tAdmin("admin.funnels.settings.mxikHint"),
                funnelSection: tAdmin("admin.funnels.settings.funnelSection"),
                slugLabel: tAdmin("admin.funnels.settings.slugLabel"),
                slugHint: tAdmin("admin.funnels.settings.slugHint"),
                slugLockedHint: tAdmin("admin.funnels.settings.slugLockedHint"),
                priceLabel: tAdmin("admin.funnels.settings.priceLabel"),
                oldPriceLabel: tAdmin("admin.funnels.settings.oldPriceLabel"),
                deliveryFeeLabel: tAdmin("admin.funnels.settings.deliveryFeeLabel"),
                abandonAfterSecLabel: tAdmin(
                  "admin.funnels.settings.abandonAfterSecLabel",
                ),
                abandonAfterSecHint: tAdmin(
                  "admin.funnels.settings.abandonAfterSecHint",
                ),
                offersTitle: tAdmin("admin.funnels.settings.offersTitle"),
                addOffer: tAdmin("admin.funnels.settings.addOffer"),
                offerTitleLabel: tAdmin("admin.funnels.settings.offerTitleLabel"),
                offerQtyLabel: tAdmin("admin.funnels.settings.offerQtyLabel"),
                offerPriceLabel: tAdmin("admin.funnels.settings.offerPriceLabel"),
                offerBadgeLabel: tAdmin("admin.funnels.settings.offerBadgeLabel"),
                offerDefaultLabel: tAdmin("admin.funnels.settings.offerDefaultLabel"),
                moveUp: tAdmin("admin.funnels.settings.moveUp"),
                moveDown: tAdmin("admin.funnels.settings.moveDown"),
                removeOffer: tAdmin("admin.funnels.settings.removeOffer"),
                paymentSection: tAdmin("admin.funnels.settings.paymentSection"),
                codEnabledLabel: tAdmin("admin.funnels.settings.codEnabledLabel"),
                atmosEnabledLabel: tAdmin("admin.funnels.settings.atmosEnabledLabel"),
                atmosNotConnected: tAdmin("admin.funnels.settings.atmosNotConnected"),
                prepayEnabledLabel: tAdmin("admin.funnels.settings.prepayEnabledLabel"),
                prepayAmountLabel: tAdmin("admin.funnels.settings.prepayAmountLabel"),
                onlineIncentiveLabel: tAdmin(
                  "admin.funnels.settings.onlineIncentiveLabel",
                ),
                saveButton: tAdmin("admin.funnels.settings.saveButton"),
                savingButton: tAdmin("admin.funnels.settings.savingButton"),
                savedMessage: tAdmin("admin.funnels.settings.savedMessage"),
                createButton: tAdmin("admin.funnels.new.submit"),
                creatingButton: tAdmin("admin.funnels.new.creating"),
                confirmOpenOrdersTitle: tAdmin(
                  "admin.funnels.settings.confirmOpenOrdersTitle",
                ),
                confirmOpenOrdersButton: tAdmin(
                  "admin.funnels.settings.confirmOpenOrdersButton",
                ),
                cancelButton: tAdmin("admin.funnels.settings.cancelButton"),
              }}
            />
          )}
        </CardContent>
      </Card>
    </AdminShell>
  );
}

export default function AdminFunnelNewPage(props: AdminNewFunnelPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <NewFunnelContent searchParams={props.searchParams} />
    </Suspense>
  );
}
