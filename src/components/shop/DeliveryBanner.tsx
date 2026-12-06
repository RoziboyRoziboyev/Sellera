import { Truck } from "lucide-react";
import { t } from "@/lib/i18n";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";

interface DeliveryBannerProps {
  deliveryInfo: string;
  deliveryFeeTiyin: string;
}

export function DeliveryBanner({
  deliveryInfo,
  deliveryFeeTiyin,
}: DeliveryBannerProps) {
  const fee = parseDbTiyin(deliveryFeeTiyin);
  const feeLabel =
    fee === 0n
      ? t("landing.deliveryFree")
      : t("landing.deliveryFee", { price: formatMoney(fee) });

  if (!deliveryInfo && fee === 0n) {
    return null;
  }

  return (
    <section
      aria-labelledby="delivery-heading"
      className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4"
    >
      <Truck
        className="mt-0.5 size-5 shrink-0 text-brand"
        aria-hidden="true"
      />
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="delivery-heading" className="text-sm font-bold text-slate-900">
            {t("landing.deliveryTitle")}
          </h2>
          <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-brand-strong ring-1 ring-emerald-200">
            {feeLabel}
          </span>
        </div>
        {deliveryInfo && (
          <p className="text-xs leading-relaxed text-slate-700">
            {deliveryInfo}
          </p>
        )}
      </div>
    </section>
  );
}
