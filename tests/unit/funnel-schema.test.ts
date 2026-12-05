import { describe, expect, it } from "vitest";
import {
  funnelContentSchema,
  parseFunnelContent,
} from "@/lib/funnel/schema";

describe("funnel content schema (docs/MVP.md 3.1)", () => {
  it("parses a complete valid content payload", () => {
    const parsed = funnelContentSchema.parse({
      shopName: "TechMarket",
      headline: "Ultra Watch 9 — qo'ng'iroq, puls va 7 kunlik batareya",
      subheadline: "Butun O'zbekiston bo'ylab yetkazish",
      images: [
        "https://example.supabase.co/storage/v1/object/public/funnels/1/1.jpg",
      ],
      videoUrl: null,
      countdown: { enabled: true, endsAt: "2026-12-31T23:59:00+05:00" },
      stockBadge: { enabled: true },
      benefits: [{ title: "Ko'rib to'lash", text: "Tekshirib to'laysiz" }],
      reviews: [{ name: "Dilshod", text: "Ajoyib mahsulot", image: null }],
      faq: [{ q: "Yetkazish qancha vaqt?", a: "Toshkent 1 kun" }],
      ctaText: "Buyurtma berish",
      deliveryInfo: "Toshkent bo'ylab bepul",
      privacyUrl: "/maxfiylik",
    });

    expect(parsed.shopName).toBe("TechMarket");
    expect(parsed.countdown.enabled).toBe(true);
    expect(parsed.benefits).toHaveLength(1);
    expect(parsed.faq).toHaveLength(1);
  });

  it("fills sensible defaults for minimal JSON", () => {
    const parsed = parseFunnelContent({}, "Ultra Watch 9", "TechMarket");
    expect(parsed.headline).toBe("Ultra Watch 9");
    expect(parsed.shopName).toBe("TechMarket");
    expect(parsed.images).toEqual([]);
    expect(parsed.countdown.enabled).toBe(false);
    expect(parsed.stockBadge.enabled).toBe(false);
    expect(parsed.ctaText).toBe("Buyurtma berish");
    expect(parsed.privacyUrl).toBe("/maxfiylik");
  });

  it("rejects javascript: URLs in images and privacyUrl", () => {
    expect(() =>
      funnelContentSchema.parse({
        headline: "Test",
        images: ["javascript:alert(1)"],
      }),
    ).toThrow();

    expect(() =>
      funnelContentSchema.parse({
        headline: "Test",
        privacyUrl: "javascript:void(0)",
      }),
    ).toThrow();
  });

  it("rejects invalid countdown date string", () => {
    expect(() =>
      funnelContentSchema.parse({
        headline: "Test",
        countdown: { enabled: true, endsAt: "not-a-date" },
      }),
    ).toThrow();
  });
});
