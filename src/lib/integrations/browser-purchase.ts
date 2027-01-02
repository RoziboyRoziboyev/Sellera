import type { PaymentMethod } from "@/lib/orders/pricing";
import type { PaymentStatus } from "@/lib/orders/transitions";

/** Meta bir xil event_id'ni 48 soat birlashtiradi. Soat farqi va kechikish uchun yarmi qoldirilgan. */
export const BROWSER_PURCHASE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Natija sahifasi brauzerdan Purchase yuborsinmi. Qaror serverda, bazadagi to'lov vaqti bo'yicha:
 * xaridor havolani boshqa telefonda yoki xotirasi tozalangan brauzerda ochsa ham sotuv ikkilanmaydi.
 * COD va predoplatada sotuvni yetkazilganda server yuboradi.
 */
export function shouldTrackBrowserPurchase(
  order: { paymentMethod: PaymentMethod | null; paymentStatus: PaymentStatus; paidAt: string | null },
  nowMs = Date.now(),
): boolean {
  if (order.paymentMethod !== "atmos_full") return false;
  // To'lov shu sahifa ochiq turganda tasdiqlanadi
  if (order.paymentStatus !== "paid") return true;
  const paidMs = order.paidAt ? Date.parse(order.paidAt) : NaN;
  return Number.isFinite(paidMs) && nowMs - paidMs < BROWSER_PURCHASE_WINDOW_MS;
}
