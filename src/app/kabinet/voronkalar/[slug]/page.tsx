import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FunnelEditor } from "@/components/seller/FunnelEditor";
import { SellerShell } from "@/components/seller/SellerShell";
import { display as displayPhone } from "@/lib/phone";
import { getSellerFunnelForEdit } from "@/lib/seller/editor-queries";
import { getFunnelNeeds } from "@/lib/seller/funnel-editor";
import { getSellerMessages, tSeller } from "@/lib/seller/i18n";
import { requireSeller } from "@/lib/seller/require-seller";

interface EditorPageProps {
  params: Promise<{ slug: string }>;
}

async function EditorContent({ params }: EditorPageProps) {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const { slug } = await params;
  const funnel = await getSellerFunnelForEdit(session.workspaceId, slug);
  if (!funnel) notFound();
  const { content } = funnel;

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
        <div>
          <Link
            href="/kabinet/voronkalar"
            className="text-sm font-medium text-emerald-700 hover:underline"
          >
            ← {tSeller("seller.editor.back")}
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words text-slate-900">
            {funnel.productName}
          </h1>
        </div>
        <FunnelEditor
          key={funnel.id}
          funnelId={funnel.id}
          slug={funnel.slug}
          initialStatus={funnel.status}
          initialUpdatedAt={funnel.updatedAt}
          initialNeeds={getFunnelNeeds(funnel)}
          atmosConnected={funnel.atmosConnected}
          labels={getSellerMessages().editor}
          initialValues={{
            productName: funnel.productName,
            mxikCode: funnel.mxikCode,
            slug: funnel.slug,
            deliveryFeeSoum: String(funnel.deliveryFeeSoum),
            oldPriceSoum: funnel.oldPriceSoum === null ? "" : String(funnel.oldPriceSoum),
            offers: (funnel.offers.length > 0
              ? funnel.offers
              : [
                  {
                    title: tSeller("seller.editor.offers.unit", { count: 1 }),
                    quantity: 1,
                    priceSoum: funnel.priceSoum,
                    badge: "",
                    isDefault: true,
                  },
                ]
            ).map((o) => ({
              title: o.title,
              quantity: String(o.quantity),
              priceSoum: String(o.priceSoum),
              badge: o.badge,
              isDefault: o.isDefault,
            })),
            payment: {
              cod: funnel.codEnabled,
              atmos: funnel.atmosEnabled,
              prepay: funnel.prepayEnabled,
              prepayAmountSoum: String(funnel.prepayAmountSoum),
              onlineIncentivePercent: String(funnel.onlineIncentivePercent),
            },
            headline: content.headline,
            subheadline: content.subheadline,
            ctaText: content.ctaText,
            deliveryInfo: content.deliveryInfo,
            images: content.images,
            videoUrl: content.videoUrl ?? "",
            countdownEnabled: content.countdown.enabled,
            countdownEndsAtLocal: funnel.countdownEndsAtLocal,
            stockBadgeEnabled: content.stockBadge.enabled,
            benefits: content.benefits,
            reviews: content.reviews.map(({ name, text, rating }) => ({ name, text, rating })),
            faq: content.faq,
            seller: {
              ...content.seller,
              phone: content.seller.phone ? displayPhone(content.seller.phone) : "",
            },
          }}
        />
      </div>
    </SellerShell>
  );
}

export default function KabinetFunnelEditorPage({ params }: EditorPageProps) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <EditorContent params={params} />
    </Suspense>
  );
}
