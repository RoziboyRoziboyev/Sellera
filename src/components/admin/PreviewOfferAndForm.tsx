"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { OfferSelector } from "@/components/shop/OfferSelector";
import type { LandingOffer } from "@/lib/funnel/queries";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";

export interface PreviewFormLabels {
  formTitle: string;
  nameLabel: string;
  namePlaceholder: string;
  phoneLabel: string;
  ctaText: string;
  disabledHint: string;
}

export function PreviewOfferAndForm({
  offers,
  fallbackPriceTiyin,
  labels,
}: {
  offers: LandingOffer[];
  fallbackPriceTiyin: string;
  labels: PreviewFormLabels;
}) {
  const defaultOffer = offers.find((o) => o.isDefault) ?? offers[0] ?? null;
  const [selectedOfferId, setSelectedOfferId] = useState<string>(
    defaultOffer?.id ?? "",
  );
  const activeOffer =
    offers.find((o) => o.id === selectedOfferId) ?? defaultOffer;
  const activePriceTiyin = parseDbTiyin(
    activeOffer?.priceTiyin ?? fallbackPriceTiyin,
  );

  return (
    <div className="space-y-6">
      <OfferSelector
        offers={offers}
        selectedOfferId={selectedOfferId}
        onSelect={setSelectedOfferId}
      />

      <Card className="border-slate-200 p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">
            {labels.formTitle}
          </h2>
          <span className="text-sm font-extrabold tabular-nums text-emerald-700">
            {formatMoney(activePriceTiyin)}
          </span>
        </div>

        <form onSubmit={(e) => e.preventDefault()} className="space-y-3 opacity-75">
          <div>
            <label
              htmlFor="preview-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              {labels.nameLabel}
            </label>
            <input
              id="preview-name"
              type="text"
              disabled
              readOnly
              placeholder={labels.namePlaceholder}
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-500"
            />
          </div>

          <div>
            <label
              htmlFor="preview-phone"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              {labels.phoneLabel}
            </label>
            <input
              id="preview-phone"
              type="tel"
              disabled
              readOnly
              value="+998 90 123 45 67"
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-500"
            />
          </div>

          <button
            type="submit"
            disabled
            className="h-12 w-full cursor-not-allowed rounded-xl bg-emerald-600/60 px-4 text-base font-bold text-white"
          >
            {labels.ctaText}
          </button>

          <p className="text-center text-xs font-medium text-amber-700">
            {labels.disabledHint}
          </p>
        </form>
      </Card>
    </div>
  );
}
