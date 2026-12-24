import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import { notFound } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { BenefitsList } from "@/components/shop/BenefitsList";
import { CountdownTimer } from "@/components/shop/CountdownTimer";
import { DeliveryBanner } from "@/components/shop/DeliveryBanner";
import { FaqAccordion } from "@/components/shop/FaqAccordion";
import { Gallery } from "@/components/shop/Gallery";
import { PixelScript } from "@/components/shop/PixelScript";
import { ReviewsList } from "@/components/shop/ReviewsList";
import { ShopFooter } from "@/components/shop/ShopFooter";
import { ShopInteractiveSection } from "@/components/shop/ShopInteractiveSection";
import { StockBadge } from "@/components/shop/StockBadge";
import { VisitTracker } from "@/components/shop/VisitTracker";
import {
  FUNNEL_REVALIDATE_SECONDS,
  funnelCacheTag,
  getActiveFunnelBySlug,
} from "@/lib/funnel/queries";
import { t } from "@/lib/i18n";
import {
  discountPercent,
  format as formatMoney,
  parseDbTiyin,
} from "@/lib/money";

export const instant = false;

interface ShopPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: ShopPageProps): Promise<Metadata> {
  const { slug } = await params;
  const funnel = await getActiveFunnelBySlug(slug);

  if (!funnel) {
    notFound();
  }

  const heroImage = funnel.content.images[0];
  return {
    title: `${funnel.content.headline} | ${funnel.content.shopName}`,
    description:
      funnel.content.subheadline ||
      `${funnel.product.name} — ${funnel.content.shopName}`,
    openGraph: {
      title: funnel.content.headline,
      description: funnel.content.subheadline || funnel.product.name,
      ...(heroImage ? { images: [{ url: heroImage }] } : {}),
    },
  };
}

export default async function ShopLandingPage({ params }: ShopPageProps) {
  "use cache";
  const { slug } = await params;
  cacheLife({ revalidate: FUNNEL_REVALIDATE_SECONDS });
  cacheTag("funnels", funnelCacheTag(slug));

  const funnel = await getActiveFunnelBySlug(slug);

  if (!funnel) {
    notFound();
  }

  const priceTiyin = parseDbTiyin(funnel.priceTiyin);
  const oldPriceTiyin = funnel.oldPriceTiyin
    ? parseDbTiyin(funnel.oldPriceTiyin)
    : null;
  const discountPct = discountPercent(priceTiyin, oldPriceTiyin);

  return (
    <div className="min-h-screen bg-slate-100">
      <PixelScript
        pixelId={funnel.workspace.metaPixelId}
        productId={funnel.product.id}
        productName={funnel.product.name}
        priceTiyin={funnel.priceTiyin}
        metaCurrency={funnel.workspace.metaCurrency}
      />
      <VisitTracker funnelId={funnel.id} />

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

          {funnel.salesPaused ? (
            <p
              role="status"
              className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-base font-semibold text-slate-800"
            >
              {t("errors.salesPaused")}
            </p>
          ) : (
            <ShopInteractiveSection
              funnelId={funnel.id}
              slug={funnel.slug}
              offers={funnel.offers}
              fallbackPriceTiyin={funnel.priceTiyin}
              ctaText={funnel.content.ctaText || t("landing.defaultCta")}
              privacyUrl={funnel.content.privacyUrl || "/maxfiylik"}
              metaCurrency={funnel.workspace.metaCurrency}
              turnstileSiteKey={funnel.e2eTurnstileSiteKey}
            />
          )}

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
