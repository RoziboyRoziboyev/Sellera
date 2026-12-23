import { describe, expect, it } from "vitest";
import { computeChangedContentFields } from "@/lib/admin/audit";
import { funnelContentInputSchema } from "@/lib/funnel/content-assets";
import {
  EMPTY_SELLER_INFO,
  funnelContentSchema,
  isSellerInfoComplete,
  parseFunnelContent,
  readSellerInfo,
} from "@/lib/funnel/schema";

const seller = {
  legalName: "YaTT Test",
  phone: "+998 90 123 45 67",
  address: "Toshkent",
  email: "a@example.uz",
  returnPolicy: "Almashtiriladi",
};

describe("sotuvchi rekvizitlari", () => {
  it("telefonni 998XXXXXXXXX ko'rinishiga keltiradi va ikki marta parse qilinsa ham o'zgarmaydi", () => {
    const first = funnelContentInputSchema.parse({ headline: "H", seller });
    expect(first.seller.phone).toBe("998901234567");
    const second = funnelContentSchema.parse(first);
    expect(second.seller).toEqual(first.seller);
    expect(isSellerInfoComplete(second.seller)).toBe(true);
  });

  it("noto'g'ri telefon va emailni maydon nomi bilan rad etadi", () => {
    const res = funnelContentInputSchema.safeParse({
      headline: "H",
      seller: { ...seller, phone: "123", email: "xato" },
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      const paths = res.error.issues.map((i) => i.path.join("."));
      expect(paths).toContain("seller.phone");
      expect(paths).toContain("seller.email");
    }
  });

  it("eski mazmunda rekvizit bo'lmasa bo'sh qiymat beradi, sahifa yiqilmaydi", () => {
    expect(parseFunnelContent({}, "H", "S").seller).toEqual(EMPTY_SELLER_INFO);
    expect(
      parseFunnelContent({ seller: { phone: "buzuq" } }, "H", "S").seller,
    ).toEqual(EMPTY_SELLER_INFO);
    expect(readSellerInfo(null)).toEqual(EMPTY_SELLER_INFO);
  });

  it("bitta maydon bo'sh bo'lsa ham to'liq hisoblanmaydi", () => {
    for (const key of Object.keys(seller)) {
      expect(
        isSellerInfoComplete(readSellerInfo({ seller: { ...seller, [key]: " " } })),
      ).toBe(false);
    }
  });

  it("audit rekvizit o'zgarganini faqat maydon nomi bilan yozadi", () => {
    const before = parseFunnelContent({}, "H", "S");
    const after = parseFunnelContent({ seller }, "H", "S");
    expect(computeChangedContentFields(before, after)).toEqual(["seller"]);
  });
});
