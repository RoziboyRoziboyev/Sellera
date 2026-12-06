import { Flame } from "lucide-react";
import { t } from "@/lib/i18n";

interface StockBadgeProps {
  enabled: boolean;
  stockQty: number | null;
}

/**
 * docs/MVP.md 3.1-bo'lim: stockBadge faqat products.stock_qty bo'lsa ko'rinadi.
 */
export function StockBadge({ enabled, stockQty }: StockBadgeProps) {
  if (!enabled || stockQty === null || stockQty <= 0) {
    return null;
  }

  return (
    <div
      data-testid="stock-badge"
      className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-urgent ring-1 ring-orange-200"
    >
      <Flame className="size-3.5 shrink-0 text-urgent" aria-hidden="true" />
      <span>{t("landing.stockLeft", { count: stockQty })}</span>
    </div>
  );
}
