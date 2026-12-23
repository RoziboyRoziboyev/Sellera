import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ShieldCheck } from "lucide-react";
import { AdminPageSkeleton } from "@/components/admin/AdminShell";
import { PreviewOfferAndForm } from "@/components/admin/PreviewOfferAndForm";
import { BenefitsList } from "@/components/shop/BenefitsList";
import { CountdownTimer } from "@/components/shop/CountdownTimer";
import { DeliveryBanner } from "@/components/shop/DeliveryBanner";
import { FaqAccordion } from "@/components/shop/FaqAccordion";
import { Gallery } from "@/components/shop/Gallery";
import { ReviewsList } from "@/components/shop/ReviewsList";
import { ShopFooter } from "@/components/shop/ShopFooter";
import { StockBadge } from "@/components/shop/StockBadge";
import { tAdmin } from "@/lib/admin/i18n";
import { getAdminFunnelForPreview } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";
import { t } from "@/lib/i18n";
import {
  discountPercent,
  format as formatMoney,
  parseDbTiyin,
} from "@/lib/money";

interface AdminFunnelPreviewPageProps {
  params: Promise<{ slug: string }>;
}

async function FunnelPreviewInner({ params }: AdminFunnelPreviewPageProps) {
  await connection();
  await requireAdmin({ allowE2EFixtureReadOnly: true });
  const { slug } = await params;

  const preview = await getAdminFunnelForPreview(slug);
  if (!preview) {
    notFound();
  }

  const { funnelData: funnel, status } = preview;
  const priceTiyin = parseDbTiyin(funnel.priceTiyin);
  const oldPriceTiyin = funnel.oldPriceTiyin
    ? parseDbTiyin(funnel.oldPriceTiyin)
    : null;
  const discountPct = discountPercent(priceTiyin, oldPriceTiyin);

  return (
    <div className="min-h-screen bg-slate-100">
      <div
        role="banner"
        className="sticky top-0 z-30 border-b border-amber-300 bg-amber-100 px-4 py-2.5 text-amber-950"
      >
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <strong className="font-bold">
              {tAdmin("admin.funnels.preview.bannerTitle")}
            </strong>{" "}
            <span className="text-amber-900">
              ({tAdmin("admin.funnels.preview.statusLabel")}:{" "}
              {tAdmin(`admin.statuses.${status}`)}) —{" "}
              {tAdmin("admin.funnels.preview.bannerText")}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 font-medium">
            <Link
              href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/content`}
              className="rounded border border-amber-400 bg-white px-2.5 py-1 text-slate-800 hover:bg-amber-50"
            >
              {tAdmin("admin.funnels.preview.backToContent")}
            </Link>
            <Link
              href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/settings`}
              className="rounded border border-amber-400 bg-white px-2.5 py-1 text-slate-800 hover:bg-amber-50"
            >
              {tAdmin("admin.funnels.preview.backToSettings")}
            </Link>
          </div>
        </div>
      </div>

      {/* Meta Pixel va VisitTracker (/api/v1/visits) oldindan ko'rishda YUKLANMAYDI */}
      <div className="mx-auto min-h-screen max-w-[430px] bg-white shadow-sm">
        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <span className="text-sm font-bold tracking-tight text-slate-900">
            {funnel.content.shopName}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-brand">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            {t("landing.trustedBadge")}
          </span>
        </header>

        <Gallery
          images={funnel.content.images}
          headline={funnel.content.headline}
          shopName={funnel.content.shopName}
          discountPercent={discountPct}
          videoUrl={funnel.content.videoUrl ?? null}
        />

        <main className="space-y-6 px-4 py-5">
          <section className="space-y-3">
            <div className="space-y-1.5">
              <h1 className="text-xl leading-snug font-extrabold tracking-tight text-slate-950">
                {funnel.content.headline}
              </h1>
              {funnel.content.subheadline && (
                <p className="text-sm leading-relaxed text-slate-600">
                  {funnel.content.subheadline}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-baseline gap-2.5 tabular-nums">
              <span className="text-3xl font-extrabold tracking-tight text-slate-950">
                {formatMoney(priceTiyin)}
              </span>
              {oldPriceTiyin !== null && (
                <span className="text-base font-medium text-slate-600 line-through">
                  {formatMoney(oldPriceTiyin)}
                </span>
              )}
              {discountPct !== null && (
                <span className="rounded-md bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">
                  {t("landing.discountBadge", { percent: discountPct })}
                </span>
              )}
            </div>

            <StockBadge
              enabled={funnel.content.stockBadge.enabled}
              stockQty={funnel.product.stockQty}
            />

            <CountdownTimer
              enabled={funnel.content.countdown.enabled}
              endsAt={funnel.content.countdown.endsAt}
            />
          </section>

          <PreviewOfferAndForm
            offers={funnel.offers}
            fallbackPriceTiyin={funnel.priceTiyin}
            labels={{
              formTitle: t("landing.orderFormTitle"),
              nameLabel: t("landing.nameLabel"),
              namePlaceholder: t("landing.namePlaceholder"),
              phoneLabel: t("landing.phoneLabel"),
              ctaText: funnel.content.ctaText || t("landing.defaultCta"),
              disabledHint: tAdmin("admin.funnels.preview.openFormDisabledHint"),
            }}
          />

          <DeliveryBanner
            deliveryInfo={funnel.content.deliveryInfo}
            deliveryFeeTiyin={funnel.deliveryFeeTiyin}
          />

          <BenefitsList benefits={funnel.content.benefits} />

          <ReviewsList reviews={funnel.content.reviews} />

          <FaqAccordion items={funnel.content.faq} />
        </main>

        <ShopFooter
          shopName={funnel.content.shopName}
          privacyUrl={funnel.content.privacyUrl || "/maxfiylik"}
          termsUrl={`/shop/${funnel.slug}/shartlar`}
        />
      </div>
    </div>
  );
}

export default function AdminFunnelPreviewPage(
  props: AdminFunnelPreviewPageProps,
) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <FunnelPreviewInner params={props.params} />
    </Suspense>
  );
}
