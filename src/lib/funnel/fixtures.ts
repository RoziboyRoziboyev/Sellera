import type { LandingFunnelData } from "@/lib/funnel/queries";

export const E2E_FIXTURE_FUNNEL_ID = "11111111-1111-4111-8111-111111111111";
export const E2E_FIXTURE_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
export const E2E_FIXTURE_PRODUCT_ID = "33333333-3333-4333-8333-333333333333";

/**
 * Faqat SELLERA_E2E_FIXTURES=1 muhitida Playwright e2e testlari uchun ishlatiladi.
 * Production da hech qachon faollashmaydi.
 */
export function getE2EFixtureFunnel(slug: string): LandingFunnelData | null {
  if (process.env.SELLERA_E2E_FIXTURES !== "1") {
    return null;
  }

  if (slug !== "test") {
    return null;
  }

  return {
    id: E2E_FIXTURE_FUNNEL_ID,
    workspaceId: E2E_FIXTURE_WORKSPACE_ID,
    productId: E2E_FIXTURE_PRODUCT_ID,
    slug: "test",
    locale: "uz",
    priceTiyin: "19900000",
    oldPriceTiyin: "35000000",
    deliveryFeeTiyin: "0",
    workspace: {
      id: E2E_FIXTURE_WORKSPACE_ID,
      name: "Test do'kon",
      slug: "test",
      metaPixelId: "123456789012345",
    },
    product: {
      id: E2E_FIXTURE_PRODUCT_ID,
      name: "Test mahsulot",
      stockQty: 14,
    },
    content: {
      shopName: "Test do'kon",
      headline: "Ultra Watch 9 — qo'ng'iroq, puls va 7 kunlik batareya",
      subheadline: "Butun O'zbekiston bo'ylab tezkor yetkazish",
      images: ["/demo-watch.svg"],
      videoUrl: null,
      countdown: {
        enabled: true,
        endsAt: "2027-12-31T23:59:00+05:00",
      },
      stockBadge: {
        enabled: true,
      },
      benefits: [
        {
          title: "Ko'rib to'lash",
          text: "Kuryerdan olib, tekshirib to'laysiz",
        },
        {
          title: "Tezkor yetkazish",
          text: "Toshkent 1 kun, viloyatlar 1–3 kun",
        },
      ],
      reviews: [
        {
          name: "Dilshod",
          text: "Juda sifatli mahsulot, ertasi kuniyoq yetkazib berishdi.",
          image: null,
        },
      ],
      faq: [
        {
          q: "Yetkazish qancha vaqt?",
          a: "Toshkent 1 kun, viloyatlar 1–3 kun.",
        },
      ],
      ctaText: "Buyurtma berish",
      deliveryInfo: "Toshkent bo'ylab bepul, viloyatlarga 25 000 so'm",
      privacyUrl: "/maxfiylik",
    },
    offers: [
      {
        id: "44444444-4444-4444-8444-444444444401",
        title: "1 dona",
        quantity: 1,
        priceTiyin: "19900000",
        badge: null,
        isDefault: false,
        sort: 1,
      },
      {
        id: "44444444-4444-4444-8444-444444444402",
        title: "2 dona",
        quantity: 2,
        priceTiyin: "34900000",
        badge: "Tejamkor",
        isDefault: false,
        sort: 2,
      },
      {
        id: "44444444-4444-4444-8444-444444444403",
        title: "2 + 1 sovg'a",
        quantity: 3,
        priceTiyin: "39800000",
        badge: "Eng mashhur",
        isDefault: true,
        sort: 3,
      },
    ],
  };
}
