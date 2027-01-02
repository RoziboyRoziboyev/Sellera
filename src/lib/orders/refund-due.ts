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

/**
 * Mijozdan hali undiriladigan naqd summa. Yopilgan (bekor, qaytgan) yoki to'liq to'langan buyurtmada 0.
 * Bazadagi `cod_tiyin` shunchaki jami − to'langan: yopilgan buyurtmada undiruv summasi emas.
 */
export function getCashDueTiyin(order: {
  fulfillmentStatus: string;
  paymentStatus: string;
  totalTiyin: bigint | string | number | null | undefined;
  paidTiyin: bigint | string | number | null | undefined;
}): Tiyin {
  if (
    order.fulfillmentStatus === "cancelled" ||
    order.fulfillmentStatus === "returned" ||
    order.paymentStatus === "paid" ||
    order.paymentStatus === "refunded"
  ) {
    return 0n;
  }
  const due = parseDbTiyin(order.totalTiyin ?? 0) - parseDbTiyin(order.paidTiyin ?? 0);
  return due > 0n ? due : 0n;
}
