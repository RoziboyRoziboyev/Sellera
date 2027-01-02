import type { z } from "zod";

/** Server xatosidagi yo'l (`offers.1.priceSoum`) → muharrirdagi maydon ID'si. */
const FIELD_IDS: Record<string, string> = {
  productName: "ed-name",
  slug: "ed-slug",
  deliveryFeeSoum: "ed-delivery",
  oldPriceSoum: "ed-old",
  headline: "ed-headline",
  subheadline: "ed-sub",
  deliveryInfo: "ed-dinfo",
  ctaText: "ed-cta",
  videoUrl: "ed-video",
  countdownEndsAtLocal: "ed-cd",
  "countdown.endsAt": "ed-cd",
  mxikCode: "ed-mxik",
  prepayAmountSoum: "ed-prepayAmountSoum",
  "payment.prepayAmountSoum": "ed-prepayAmountSoum",
  onlineIncentivePercent: "ed-onlineIncentivePercent",
  "payment.onlineIncentivePercent": "ed-onlineIncentivePercent",
  "seller.legalName": "ed-s-legalName",
  "seller.phone": "ed-s-phone",
  "seller.address": "ed-s-address",
  "seller.email": "ed-s-email",
  "seller.returnPolicy": "ed-s-return",
};

const LIST_FIELDS: Record<string, { prefix: string; names: Record<string, string> }> = {
  offers: { prefix: "of", names: { title: "title", quantity: "qty", priceSoum: "price", badge: "badge" } },
  benefits: { prefix: "be", names: { title: "t", text: "x" } },
  reviews: { prefix: "re", names: { name: "n", rating: "r", text: "t" } },
  faq: { prefix: "fa", names: { q: "q", a: "a" } },
};

export interface InvalidEditorField {
  id: string;
  text: string;
}

export function editorFieldId(path: string): string | null {
  if (Object.hasOwn(FIELD_IDS, path)) return FIELD_IDS[path];
  const [group, index, name, ...rest] = path.split(".");
  const list = Object.hasOwn(LIST_FIELDS, group) ? LIST_FIELDS[group] : null;
  if (!list || !/^\d+$/.test(index ?? "") || !name || rest.length > 0) return null;
  return Object.hasOwn(list.names, name) ? `${list.prefix}-${index}-${list.names[name]}` : null;
}

/**
 * Sahifada haqiqatan bor birinchi xato maydon. Topilmasa null: umumiy xato matni baribir ko'rinadi
 * (masalan, "kamida bitta to'lov usuli" bitta maydonga tegishli emas).
 */
export function findInvalidField(
  errors: Record<string, string> | undefined,
  exists: (id: string) => boolean,
): InvalidEditorField | null {
  for (const [path, text] of Object.entries(errors ?? {})) {
    const id = editorFieldId(path);
    if (id && text && exists(id)) return { id, text };
  }
  return null;
}

/** Sxemada o'z matni yo'q qoidalar uchun: sotuvchi inglizcha "Too small" ko'rmasin. */
export const editorErrorText: z.core.$ZodErrorMap = (issue) => {
  if (issue.code === "too_small") {
    if (issue.origin === "string") {
      return Number(issue.minimum) <= 1 ? "Bo'sh qolmasin" : `Kamida ${issue.minimum} ta belgi yozing`;
    }
    if (issue.origin === "array") return `Kamida ${issue.minimum} ta bo'lsin`;
    return issue.inclusive ? `${issue.minimum} dan kam bo'lmasin` : `${issue.minimum} dan katta bo'lsin`;
  }
  if (issue.code === "too_big") {
    if (issue.origin === "string") return `Ko'pi bilan ${issue.maximum} ta belgi`;
    if (issue.origin === "array") return `Ko'pi bilan ${issue.maximum} ta`;
    return `${issue.maximum} dan oshmasin`;
  }
  return "To'g'ri to'ldiring";
};
