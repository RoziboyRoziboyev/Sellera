import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/seller/funnel-actions", () => ({ saveSellerFunnelAction: vi.fn(), setSellerFunnelActiveAction: vi.fn() }));

import { FunnelEditor, type EditorValues } from "@/components/seller/FunnelEditor";
import { funnelSettingsInputSchema } from "@/lib/admin/validation";
import { funnelContentInputSchema } from "@/lib/funnel/content-assets";
import { formatZodErrors } from "@/lib/integrations/mutation-types";
import { editorErrorText, editorFieldId, findInvalidField } from "@/lib/seller/editor-fields";
import { sellerFunnelFormSchema } from "@/lib/seller/funnel-editor";
import messages from "../../messages/uz.seller.json";

const values: EditorValues = {
  productName: "A", slug: "a", mxikCode: "", deliveryFeeSoum: "0", oldPriceSoum: "",
  offers: [1, 2].map((n) => ({ title: "x", quantity: String(n), priceSoum: "1", badge: "", isDefault: n === 1 })),
  payment: { cod: true, atmos: true, prepay: true, prepayAmountSoum: "1", onlineIncentivePercent: "1" },
  headline: "h", subheadline: "", ctaText: "c", deliveryInfo: "", images: [], videoUrl: "",
  countdownEnabled: true, countdownEndsAtLocal: "", stockBadgeEnabled: false,
  benefits: [{ title: "a", text: "b" }], reviews: [{ name: "a", text: "b", rating: 5 }], faq: [{ q: "a", a: "b" }],
  seller: { legalName: "", phone: "", address: "", email: "", returnPolicy: "" },
};
const html = renderToStaticMarkup(createElement(FunnelEditor, {
  funnelId: "f", slug: "a", initialStatus: "draft", initialUpdatedAt: "t", initialNeeds: [], initialValues: values,
  atmosConnected: true, labels: messages.seller.editor,
}));
const rendered = new Set([...html.matchAll(/<(?:input|textarea|select)[^>]*? id="([^"]+)"/g)].map((m) => m[1]));
const exists = (id: string) => rendered.has(id);

/** Sxemadagi hamma oxirgi maydon yo'li; ro'yxatlar 0-element bilan */
function leaves(schema: z.ZodType, path: string[] = []): string[] {
  let s: unknown = schema;
  while (s instanceof z.ZodDefault || s instanceof z.ZodOptional || s instanceof z.ZodNullable || s instanceof z.ZodPipe) {
    s = s instanceof z.ZodPipe ? s.in : s.unwrap();
  }
  if (s instanceof z.ZodObject) return Object.entries(s.shape).flatMap(([k, v]) => leaves(v as z.ZodType, [...path, k]));
  if (s instanceof z.ZodArray && s.element instanceof z.ZodObject) return leaves(s.element, [...path, "0"]);
  return [path.join(".")];
}

/** Ekranda matn yoki son maydoni yo'q: umumiy xato matni qoladi. Yangi maydon qo'shilsa bu yerda ongli qaror kerak. */
const NO_FIELD = new Set([
  "funnelId", "expectedUpdatedAt", "confirmOpenPriceChange", "images", "stockBadgeEnabled", "countdownEnabled",
  "offers.0.isDefault", "payment.cod", "payment.atmos", "payment.prepay",
  "priceSoum", "abandonAfterSec", "codEnabled", "atmosEnabled", "prepayEnabled",
  "shopName", "privacyUrl", "countdown.enabled", "stockBadge.enabled", "reviews.0.image", "reviews.0.verified",
]);

describe("M59: server xatosi to'g'ri maydon ostida", () => {
  it.each([
    ["sotuvchi formasi", sellerFunnelFormSchema],
    ["narx va to'lov", funnelSettingsInputSchema],
    ["sahifa mazmuni", funnelContentInputSchema],
  ])("%s: har bir maydon ekranda bor ID ga bog'langan", (_name, schema) => {
    const paths = leaves(schema as z.ZodType);
    expect(paths.length).toBeGreaterThan(10);
    for (const path of paths) {
      const id = editorFieldId(path);
      if (NO_FIELD.has(path)) expect(id, path).toBeNull();
      else expect(rendered, `${path} → ${id}`).toContain(id);
    }
  });

  it("notanish yo'l noto'g'ri ID bermaydi, keyingi aniq xato topiladi", () => {
    for (const path of ["offers", "offers.0", "offers.0.boshqa", "offers.x.title", "offers.0.title.ichki", "seller.boshqa", "toString", "offers.0.toString", "_form"]) {
      expect(editorFieldId(path), path).toBeNull();
    }
    expect(findInvalidField({ offers: "umumiy", "offers.9.title": "ekranda yo'q", "offers.1.priceSoum": "narx" }, exists)).toEqual({ id: "of-1-price", text: "narx" });
    expect(findInvalidField({ codEnabled: "usul" }, exists)).toBeNull();
    expect(findInvalidField(undefined, exists)).toBeNull();
  });

  it("qoida matni o'zbekcha", () => {
    const res = sellerFunnelFormSchema.safeParse(
      { productName: "", headline: "x".repeat(300), offers: [{ title: "", quantity: 101, priceSoum: 0, isDefault: true }], benefits: [{}], deliveryFeeSoum: -1 },
      { error: editorErrorText },
    );
    const { fieldErrors } = formatZodErrors(res.error!.issues);
    expect(fieldErrors).toMatchObject({
      productName: "Kamida 2 ta belgi yozing", headline: "Ko'pi bilan 200 ta belgi", "offers.0.title": "Bo'sh qolmasin",
      "offers.0.quantity": "100 dan oshmasin", "offers.0.priceSoum": "0 dan katta bo'lsin", deliveryFeeSoum: "0 dan kam bo'lmasin",
      "benefits.0.title": "To'g'ri to'ldiring",
    });
    expect(Object.values(fieldErrors).join()).not.toMatch(/Too|Invalid|expected/i);
  });
});
