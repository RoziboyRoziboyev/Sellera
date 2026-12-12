"use client";

import { useCallback, useEffect, useState } from "react";
import { LeadForm } from "@/components/shop/LeadForm";
import { OfferSelector } from "@/components/shop/OfferSelector";
import { StickyBottomCta } from "@/components/shop/StickyBottomCta";
import { isTurnstileClientEnabled } from "@/components/shop/TurnstileWidget";
import type { LandingOffer } from "@/lib/funnel/queries";
import { t } from "@/lib/i18n";
import type { MetaPixelCurrency } from "@/lib/integrations/meta-currency";

interface ShopInteractiveSectionProps {
  funnelId: string;
  slug: string;
  offers: LandingOffer[];
  fallbackPriceTiyin: string;
  ctaText: string;
  privacyUrl: string;
  metaCurrency: MetaPixelCurrency;
  turnstileSiteKey?: string;
}

export function ShopInteractiveSection({
  funnelId,
  slug,
  offers,
  fallbackPriceTiyin,
  ctaText,
  privacyUrl,
  metaCurrency,
  turnstileSiteKey,
}: ShopInteractiveSectionProps) {
  const defaultOffer = offers.find((o) => o.isDefault) ?? offers[0] ?? null;
  const [selectedOfferId, setSelectedOfferId] = useState<string>(
    defaultOffer?.id ?? "",
  );
  const [shouldLoadTurnstile, setShouldLoadTurnstile] = useState(false);

  const triggerTurnstileLoad = useCallback(() => {
    setShouldLoadTurnstile(true);
  }, []);

  useEffect(() => {
    if (shouldLoadTurnstile || !isTurnstileClientEnabled(turnstileSiteKey)) {
      return;
    }

    let observer: IntersectionObserver | null = null;

    const startObserving = () => {
      const formEl = document.getElementById("order-form");
      if (!formEl || typeof IntersectionObserver === "undefined") {
        setShouldLoadTurnstile(true);
        return;
      }

      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry?.isIntersecting) {
            setShouldLoadTurnstile(true);
            observer?.disconnect();
          }
        },
        { rootMargin: "600px 0px" },
      );
      observer.observe(formEl);
    };

    // Sahifa birinchi ochilganda (scrollY=0) skript so'ralmaydi;
    // birinchi scroll bo'lishi bilan 600px yaqinlikdan Turnstile yuklanadi.
    if (window.scrollY > 0) {
      startObserving();
      return () => observer?.disconnect();
    }

    const onFirstScroll = () => {
      startObserving();
    };
    window.addEventListener("scroll", onFirstScroll, {
      passive: true,
      once: true,
    });

    return () => {
      window.removeEventListener("scroll", onFirstScroll);
      observer?.disconnect();
    };
  }, [shouldLoadTurnstile, turnstileSiteKey]);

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
          metaCurrency={metaCurrency}
          shouldLoadTurnstile={shouldLoadTurnstile}
          onRequestTurnstile={triggerTurnstileLoad}
          turnstileSiteKey={turnstileSiteKey}
        />
      </div>

      <StickyBottomCta
        offerTitle={
          selectedOffer?.title ?? t("landing.quantityUnit", { count: 1 })
        }
        priceTiyin={selectedOffer?.priceTiyin ?? fallbackPriceTiyin}
        ctaText={ctaText}
        onCtaClick={triggerTurnstileLoad}
      />
    </>
  );
}
