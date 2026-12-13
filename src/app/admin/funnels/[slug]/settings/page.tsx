import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { FunnelSettingsForm } from "@/components/admin/FunnelSettingsForm";
import { FunnelStatusPanel } from "@/components/admin/FunnelStatusPanel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tAdmin } from "@/lib/admin/i18n";
import { getAdminFunnelForEdit } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";

interface AdminFunnelSettingsPageProps {
  params: Promise<{ slug: string }>;
}

async function FunnelSettingsContent({ params }: AdminFunnelSettingsPageProps) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const { slug } = await params;

  const funnel = await getAdminFunnelForEdit(slug);
  if (!funnel) {
    notFound();
  }

  return (
    <AdminShell activeNav="sellers" adminEmail={admin.email}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/admin/sellers/${encodeURIComponent(funnel.sellerSlug)}`}
          className="text-sm font-medium text-emerald-700 hover:underline"
        >
          {tAdmin("admin.funnels.settings.backToSeller")}
        </Link>

        <div className="flex flex-wrap gap-2 text-xs font-medium">
          <span className="rounded-lg bg-emerald-600 px-3 py-1.5 text-white">
            {tAdmin("admin.funnels.tabs.settings")}
          </span>
          <Link
            href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/content`}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-100"
          >
            {tAdmin("admin.funnels.tabs.content")}
          </Link>
          <Link
            href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/preview`}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-100"
          >
            {tAdmin("admin.funnels.tabs.preview")}
          </Link>
        </div>
      </div>

      <div className="space-y-4">
        <FunnelStatusPanel
          workspaceId={funnel.workspaceId}
          funnelId={funnel.id}
          sellerSlug={funnel.sellerSlug}
          initialStatus={funnel.status}
          initialUpdatedAt={funnel.updatedAt}
          readiness={funnel.activationReadiness}
          labels={{
            title: tAdmin("admin.funnels.status.title"),
            currentStatus: tAdmin("admin.funnels.status.currentStatus"),
            readinessOk: tAdmin("admin.funnels.status.readinessOk"),
            readinessBlocked: tAdmin("admin.funnels.status.readinessBlocked"),
            activateButton: tAdmin("admin.funnels.status.activateButton"),
            pauseButton: tAdmin("admin.funnels.status.pauseButton"),
            archiveButton: tAdmin("admin.funnels.status.archiveButton"),
            draftButton: tAdmin("admin.funnels.status.draftButton"),
            saving: tAdmin("admin.funnels.status.saving"),
            changedMessage: tAdmin("admin.funnels.status.changedMessage"),
            connectOnSellerLink: tAdmin(
              "admin.funnels.status.connectOnSellerLink",
            ),
            statusNames: {
              draft: tAdmin("admin.statuses.draft"),
              active: tAdmin("admin.statuses.active"),
              paused: tAdmin("admin.statuses.paused"),
              archived: tAdmin("admin.statuses.archived"),
            },
          }}
        />

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-lg">
              <h1>
                {tAdmin("admin.funnels.settings.title")} —{" "}
                <span className="font-mono text-base">{funnel.slug}</span>
              </h1>
            </CardTitle>
            <p className="text-xs text-slate-500">
              {funnel.sellerName} ({funnel.sellerSlug})
            </p>
          </CardHeader>
          <CardContent>
            <FunnelSettingsForm
              mode="edit"
              workspaces={[
                {
                  id: funnel.workspaceId,
                  name: funnel.sellerName,
                  slug: funnel.sellerSlug,
                  atmosConnected: funnel.atmosConnected,
                },
              ]}
              initial={{
                workspaceId: funnel.workspaceId,
                sellerSlug: funnel.sellerSlug,
                funnelId: funnel.id,
                funnelStatus: funnel.status,
                expectedUpdatedAt: funnel.updatedAt,
                productName: funnel.productName,
                mxikCode: funnel.mxikCode,
                slug: funnel.slug,
                priceSoum: String(funnel.priceSoum),
                oldPriceSoum:
                  funnel.oldPriceSoum !== null
                    ? String(funnel.oldPriceSoum)
                    : "",
                deliveryFeeSoum: String(funnel.deliveryFeeSoum),
                abandonAfterSec: String(funnel.abandonAfterSec),
                codEnabled: funnel.codEnabled,
                atmosEnabled: funnel.atmosEnabled,
                prepayEnabled: funnel.prepayEnabled,
                prepayAmountSoum: String(funnel.prepayAmountSoum),
                onlineIncentivePercent: String(funnel.onlineIncentivePercent),
                offers:
                  funnel.offers.length > 0
                    ? funnel.offers.map((o) => ({
                        key: o.id,
                        title: o.title,
                        quantity: String(o.quantity),
                        priceSoum: String(o.priceSoum),
                        badge: o.badge,
                        isDefault: o.isDefault,
                      }))
                    : [
                        {
                          key: "offer-1",
                          title: "1 dona",
                          quantity: "1",
                          priceSoum: String(funnel.priceSoum),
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
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}

export default function AdminFunnelSettingsPage(
  props: AdminFunnelSettingsPageProps,
) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <FunnelSettingsContent params={props.params} />
    </Suspense>
  );
}
