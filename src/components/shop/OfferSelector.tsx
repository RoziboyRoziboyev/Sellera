"use client";

import { Card } from "@/components/ui/card";
import type { LandingOffer } from "@/lib/funnel/queries";
import { t } from "@/lib/i18n";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";

interface OfferSelectorProps {
  offers: LandingOffer[];
  selectedOfferId: string;
  onSelect: (offerId: string) => void;
}

export function OfferSelector({
  offers,
  selectedOfferId,
  onSelect,
}: OfferSelectorProps) {
  if (offers.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="packages-heading" className="space-y-3">
      <h2
        id="packages-heading"
        className="text-base font-bold tracking-tight text-slate-900"
      >
        {t("landing.packagesTitle")}
      </h2>

      <div
        role="radiogroup"
        aria-labelledby="packages-heading"
        className="grid gap-2.5"
      >
        {offers.map((offer) => {
          const isSelected = offer.id === selectedOfferId;
          const totalTiyin = parseDbTiyin(offer.priceTiyin);
          const perUnitTiyin =
            offer.quantity > 1 ? totalTiyin / BigInt(offer.quantity) : null;
          const quantityLabel = t("landing.quantityUnit", { count: offer.quantity });
          const inputId = `offer-${offer.id}`;

          return (
            <label
              key={offer.id}
              htmlFor={inputId}
              data-testid={`offer-card-${offer.sort}`}
              className="block cursor-pointer"
            >
              <input
                id={inputId}
                type="radio"
                name="funnel-offer"
                value={offer.id}
                checked={isSelected}
                onChange={() => onSelect(offer.id)}
                className="peer sr-only"
              />
              <Card
                className={`relative flex flex-row items-center justify-between gap-3 rounded-xl border-2 px-4 py-3.5 transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40 ${
                  isSelected
                    ? "border-brand bg-emerald-50/50 shadow-xs"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={`flex aspect-square size-4 shrink-0 items-center justify-center rounded-full border ${
                      isSelected
                        ? "border-brand bg-brand"
                        : "border-slate-300 bg-white"
                    }`}
                  >
                    {isSelected && (
                      <span className="size-2 rounded-full bg-white" />
                    )}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-950">
                        {offer.title}
                      </span>
                      {offer.badge && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            offer.isDefault
                              ? "bg-brand text-white"
                              : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          {offer.badge}
                        </span>
                      )}
                    </div>
                    {perUnitTiyin !== null || offer.title !== quantityLabel ? (
                      <p className="mt-0.5 text-xs text-slate-600">
                        {[
                          offer.title !== quantityLabel ? quantityLabel : null,
                          perUnitTiyin !== null
                            ? t("landing.perUnit", { price: formatMoney(perUnitTiyin) })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-base font-extrabold text-slate-950">
                    {formatMoney(totalTiyin)}
                  </p>
                </div>
              </Card>
            </label>
          );
        })}
      </div>
    </section>
  );
}
