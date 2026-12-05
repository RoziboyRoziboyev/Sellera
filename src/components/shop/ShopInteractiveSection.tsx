"use client";

import { useState } from "react";
import { LeadForm } from "@/components/shop/LeadForm";
import { OfferSelector } from "@/components/shop/OfferSelector";
import { StickyBottomCta } from "@/components/shop/StickyBottomCta";
import type { LandingOffer } from "@/lib/funnel/queries";
import { t } from "@/lib/i18n";

interface ShopInteractiveSectionProps {
  funnelId: string;
  slug: string;
  offers: LandingOffer[];
  fallbackPriceTiyin: string;
  ctaText: string;
  privacyUrl: string;
}

export function ShopInteractiveSection({
  funnelId,
  slug,
  offers,
  fallbackPriceTiyin,
  ctaText,
  privacyUrl,
}: ShopInteractiveSectionProps) {
  const defaultOffer = offers.find((o) => o.isDefault) ?? offers[0] ?? null;
  const [selectedOfferId, setSelectedOfferId] = useState<string>(
    defaultOffer?.id ?? "",
  );

  const selectedOffer =
    offers.find((o) => o.id === selectedOfferId) ?? defaultOffer;

  return (
    <>
      <div className="space-y-5">
        <OfferSelector
          offers={offers}
          selectedOfferId={selectedOffer?.id ?? ""}
          onSelect={setSelectedOfferId}
        />

        <LeadForm
          funnelId={funnelId}
          slug={slug}
          selectedOffer={selectedOffer}
          fallbackPriceTiyin={fallbackPriceTiyin}
          ctaText={ctaText}
          privacyUrl={privacyUrl}
        />
      </div>

      <StickyBottomCta
        offerTitle={
          selectedOffer?.title ?? t("landing.quantityUnit", { count: 1 })
        }
        priceTiyin={selectedOffer?.priceTiyin ?? fallbackPriceTiyin}
        ctaText={ctaText}
      />
    </>
  );
}
