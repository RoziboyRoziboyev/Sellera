export type PochtaShipmentState =
  | "creating"
  | "active"
  | "delivered"
  | "returned"
  | "cancelled"
  | "failed";

export interface PochtaShipmentSummary {
  id: string;
  orderId: string;
  seq: number;
  attemptNo: number;
  externalRef: string;
  tracking: string | null;
  trackingUrl: string | null;
  state: PochtaShipmentState;
  pochtaStatus: string | null;
  isTest: boolean;
  errorCode: string | null;
  lastSyncedAt: string | null;
  remoteUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const POCHTA_STATUS_LABELS: Record<string, string> = {
  created: "Yaratilgan",
  picked_up: "Olib ketilgan",
  at_warehouse: "Omborda",
  sorting: "Saralanmoqda",
  in_transit: "Yo'lda",
  at_branch: "Filialda",
  out_for_delivery: "Kuryerda",
  delivered: "Yetkazildi",
  delivery_failed: "Topshirish amalga oshmadi",
  returning: "Qaytarilmoqda",
  returned: "Qaytdi",
  cancelled: "Bekor qilingan",
};

const POCHTA_STATE_LABELS: Record<PochtaShipmentState, string> = {
  creating: "Yuborilmoqda…",
  active: "Faol",
  delivered: "Yetkazildi",
  returned: "Qaytdi",
  cancelled: "Bekor qilingan",
  failed: "Xato",
};

const POCHTA_ERROR_MESSAGES: Record<string, string> = {
  no_branch_for_district: "Oson Pochta bu tumanga yetkazmaydi",
  no_rate: "Bu yo'nalish uchun tarif topilmadi",
  too_large: "Jo'natma og'irligi me'yordan ortiq",
  idempotency_key_reused: "Jo'natma so'rovi eskirgan, qayta urinib ko'ring",
  bad_district: "Tuman Oson Pochta ro'yxatida yaroqsiz",
  module_disabled: "Oson Pochta kabinetida modul yoqilmagan",
  field_required: "Jo'natma ma'lumotlarida majburiy maydon to'ldirilmagan",
  invalid_fields: "Jo'natma ma'lumotlarida xato (manzil yoki telefonni tekshiring)",
  invalid_field: "Jo'natma ma'lumotlarida xato (manzil yoki telefonni tekshiring)",
  cod_lines_mismatch: "To'lov summasida tafovut aniqlandi",
  cod_mismatch: "To'lov summasida tafovut aniqlandi",
  price_mismatch: "To'lov summasida tafovut aniqlandi",
  partial_delivery: "Qisman topshirish aniqlandi, pulni qo'lda tekshiring",
  out_of_country: "Faqat O'zbekiston ichiga yetkaziladi",
  tracking_ref_invalid: "Buyurtma raqami formati mos kelmadi",
  bad_tracking: "Trek raqami formati noto'g'ri",
  client_barcode_taken: "Buyurtma kodi band, qayta urinish yangi kod ochadi",
  tracking_taken: "Buyurtma kodi band, qayta urinish yangi kod ochadi",
  ref_taken: "Buyurtma kodi band, qayta urinish yangi kod ochadi",
  auth_failed: "Oson Pochta API kaliti qabul qilinmadi",
  not_connected: "Oson Pochta ulanishi faol emas",
  pochta_unavailable:
    "Oson Pochta javob bermadi. Jo'natma ochilgan bo'lishi mumkin: pochta kabinetini tekshiring",
  ref_mismatch:
    "Oson Pochtada eski ma'lumotli jo'natma bor. Uni pochta kabinetida bekor qiling, keyin qayta urining",
  order_not_confirmed: "Buyurtma tasdiqlangan holatda emas",
  remote_not_found: "Jo'natma Oson Pochtada topilmadi",
  test_mode_mismatch: "Jo'natma sinov rejimi mos kelmadi",
  customer_erased: "O'chirilgan mijoz buyurtmasini yuborib bo'lmaydi",
  detached: "Asoschi tomonidan pochtadan ajratilgan",
  bad_request: "Jo'natma ma'lumotlarida xatolik yuz berdi",
};

export const KNOWN_POCHTA_4XX_CODES = new Set([
  "invalid_fields",
  "invalid_field",
  "bad_district",
  "module_disabled",
  "field_required",
  "cod_lines_mismatch",
  "cod_mismatch",
  "out_of_country",
  "tracking_ref_invalid",
  "bad_tracking",
  "duplicate_external_ref",
  "client_barcode_taken",
  "tracking_taken",
  "already_cancelled",
  "not_cancellable",
  "no_branch_for_district",
  "no_rate",
  "too_large",
  "idempotency_key_reused",
  "not_found",
]);

export function formatPochtaStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  const key = status.trim().toLowerCase();
  return POCHTA_STATUS_LABELS[key] ?? key;
}

export function formatPochtaStateLabel(state: string | null | undefined): string {
  if (!state) return "—";
  return POCHTA_STATE_LABELS[state as PochtaShipmentState] ?? state;
}

/**
 * Xato kodini xavfsiz o'zbekcha matnga o'giradi.
 * Oson Pochtaning xom `error` yoki `fields[].text` matni HECH QACHON chiqarilmaydi.
 */
export function formatPochtaShipmentError(
  errorCode: string | null | undefined,
  externalRef?: string | null,
): string | null {
  if (!errorCode) return null;
  const key = errorCode.trim().toLowerCase();
  if (!key) return null;
  if (key === "ref_mismatch" && externalRef && externalRef.trim()) {
    return `Oson Pochtada eski ma'lumotli jo'natma bor (${externalRef.trim()}). Uni pochta kabinetida bekor qiling, keyin qayta urining`;
  }
  return POCHTA_ERROR_MESSAGES[key] ?? "Jo'natma yaratishda xatolik yuz berdi";
}

/**
 * `tracking_url` faqat `https:` protokoli bo'lsa qaytariladi.
 */
export function sanitizeTrackingUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith("https://")) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function isOpenPochtaShipmentState(state: string | null | undefined): boolean {
  return state === "creating" || state === "active";
}

export function formatReceiverPhoneForPochta(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return "";
  return `+${digits}`;
}

export function normalizeAddressForCompare(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizePhoneDigitsForCompare(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\D/g, "");
}

export const POCHTA_SHIPMENT_ACTIVE_ERROR =
  "Avval pochtadagi jo'natmani bekor qiling";

/** `request_pochta_shipment` / `request_pochta_cancel` xatolari: Telegram va kabinet uchun bitta matn. */
export const POCHTA_REQUEST_ERRORS: ReadonlyArray<readonly [code: string, text: string]> = [
  ["ADDRESS_REQUIRED", "Avval ko'cha va uyni kiriting"],
  ["REGION_DISTRICT_MISSING", "Avval viloyat va tumanni kiriting"],
  ["STALE_ORDER", "Buyurtma manzili o'zgargan, tugmani qayta bosing"],
  ["DISTRICT_NOT_MAPPED", "Tuman Oson Pochta ro'yxatida topilmadi"],
  ["COD_NOT_WHOLE_UZS", "To'lov summasi butun so'm emas — jo'natma ochib bo'lmaydi"],
  ["PAYMENT_IN_PROGRESS", "Onlayn to'lov jarayonida — avval to'lov yakunlanishini kuting."],
  ["POCHTA_NOT_CONNECTED", "Oson Pochta ulanishi faol emas"],
  ["CUSTOMER_ERASED", "O'chirilgan mijoz buyurtmasini yuborib bo'lmaydi"],
  ["SHIPMENT_NOT_CANCELLABLE", "Bu jo'natmani bekor qilib bo'lmaydi"],
  ["ORDER_NOT_FOUND", "Buyurtma topilmadi"],
  ["INVALID_TRANSITION", "Bu holatda amalni bajarib bo'lmaydi. Sahifani yangilang."],
];

export interface SellerPochtaContext {
  connected: boolean;
  testMode: boolean;
  cancelPending: boolean;
}

export type SellerPochtaButton = { action: "send" | "retry" | "cancel"; isTest: boolean };

/** Kabinetda qaysi pochta tugmasi chiqadi: `buildOrderKeyboard` (Telegram) bilan bir xil qoida. */
export function getSellerPochtaButton(input: {
  context: SellerPochtaContext | null;
  shipment: Pick<PochtaShipmentSummary, "state" | "pochtaStatus" | "isTest"> | null;
  fulfillmentStatus: string;
}): SellerPochtaButton | null {
  const { context, shipment, fulfillmentStatus } = input;
  if (!context) return null;
  if (shipment?.state === "creating") return null;
  if (shipment?.state === "active") {
    if (context.cancelPending) return null;
    const cancellable =
      shipment.isTest ||
      ((shipment.pochtaStatus ?? "created") === "created" && fulfillmentStatus === "confirmed");
    return cancellable ? { action: "cancel", isTest: shipment.isTest } : null;
  }
  if (!context.connected || fulfillmentStatus !== "confirmed") return null;
  return {
    action: shipment?.state === "failed" ? "retry" : "send",
    isTest: context.testMode,
  };
}
