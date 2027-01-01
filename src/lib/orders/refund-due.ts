import { parseDbTiyin, type Tiyin } from "@/lib/money";

/**
 * Yopilgan (bekor yoki qaytgan) buyurtmada mijozdan olingan, hali qaytarilmagan pul.
 * Sellera pulni o'zi qaytarmaydi: faqat sotuvchini ogohlantiradi.
 */
export function getRefundDueTiyin(order: {
  fulfillmentStatus: string;
  paymentStatus: string;
  manualRefundTiyin?: bigint | string | number;
  paidTiyin: bigint | string | number | null | undefined;
}): Tiyin {
  const closed =
    order.fulfillmentStatus === "cancelled" || order.fulfillmentStatus === "returned";
  if (!closed || order.paymentStatus === "refunded") return 0n;
  const paid = parseDbTiyin(order.paidTiyin ?? 0);
  const recorded = parseDbTiyin(order.manualRefundTiyin ?? 0);
  const due = paid - recorded;
  return due > 0n ? due : 0n;
}
