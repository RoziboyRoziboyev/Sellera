import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewsList } from "@/components/shop/ReviewsList";
import { t } from "@/lib/i18n";
import {
  funnelPackSchema,
  replaceContentAssetPaths,
} from "@/lib/funnel/content-assets";
import {
  funnelContentSchema,
  parseFunnelContent,
  reviewItemSchema,
} from "@/lib/funnel/schema";

describe("Sharhlar sxemasi (verified va rating)", () => {
  it("eski production JSON (verified va rating siz) xatosiz parse bo'ladi -> verified=false, rating=null", () => {
    const legacyReview = {
      name: "Jasur",
      text: "Zo'r mahsulot ekan",
      image: null,
    };

    expect(reviewItemSchema.parse(legacyReview)).toEqual({
      name: "Jasur",
      text: "Zo'r mahsulot ekan",
      image: null,
      verified: false,
      rating: null,
    });

    const parsedContent = parseFunnelContent(
      { reviews: [legacyReview] },
      "Mahsulot",
      "Do'kon",
    );
    expect(parsedContent.reviews[0]).toEqual({
      name: "Jasur",
      text: "Zo'r mahsulot ekan",
      image: null,
      verified: false,
      rating: null,
    });

    const fullContent = funnelContentSchema.parse({
      headline: "Mahsulot",
      reviews: [{ name: "Dilshod", text: "Yaxshi" }],
    });
    expect(fullContent.reviews[0]?.verified).toBe(false);
    expect(fullContent.reviews[0]?.rating).toBeNull();

    const pack = funnelPackSchema.parse({
      funnelSlug: "test",
      content: {
        headline: "Mahsulot",
        reviews: [{ name: "Ali", text: "Tez keldi" }],
      },
    });
    const replaced = replaceContentAssetPaths(pack.content, {});
    expect(replaced.reviews[0]?.verified).toBe(false);
    expect(replaced.reviews[0]?.rating).toBeNull();
  });

  it("replaceContentAssetPaths verified va rating qiymatlarini saqlab qoladi", () => {
    const pack = funnelPackSchema.parse({
      funnelSlug: "watch",
      content: {
        headline: "Soat",
        reviews: [
          {
            name: "Malika",
            text: "Yoqdi",
            image: "images/r.png",
            verified: true,
            rating: 4,
          },
        ],
      },
    });

    const replaced = replaceContentAssetPaths(pack.content, {
      "images/r.png": "https://proj.supabase.co/storage/v1/object/public/funnel-media/w/watch/abc.png",
    });

    expect(replaced.reviews[0]).toEqual({
      name: "Malika",
      text: "Yoqdi",
      image: "https://proj.supabase.co/storage/v1/object/public/funnel-media/w/watch/abc.png",
      verified: true,
      rating: 4,
    });
  });

  it("rating 0, 6 va 4.5 ni ikkala sxema ham rad etadi", () => {
    for (const invalidRating of [0, 6, 4.5]) {
      expect(() =>
        reviewItemSchema.parse({
          name: "Ali",
          text: "Test",
          rating: invalidRating,
        }),
      ).toThrow();

      expect(() =>
        funnelPackSchema.parse({
          funnelSlug: "watch",
          content: {
            headline: "Soat",
            reviews: [
              {
                name: "Ali",
                text: "Test",
                rating: invalidRating,
              },
            ],
          },
        }),
      ).toThrow();
    }
  });
});

describe("ReviewsList komponenti", () => {
  it("verified=false bo'lsa 'Tasdiqlangan xaridor' belgisi chiqmaydi, true bo'lsa chiqadi", () => {
    const unverifiedHtml = renderToStaticMarkup(
      React.createElement(ReviewsList, {
        reviews: [{ name: "Jasur", text: "Matn", verified: false, rating: null }],
      }),
    );
    expect(unverifiedHtml).not.toContain("Tasdiqlangan xaridor");

    const omittedHtml = renderToStaticMarkup(
      React.createElement(ReviewsList, {
        reviews: [{ name: "Jasur", text: "Matn" }],
      }),
    );
    expect(omittedHtml).not.toContain("Tasdiqlangan xaridor");

    const verifiedHtml = renderToStaticMarkup(
      React.createElement(ReviewsList, {
        reviews: [{ name: "Jasur", text: "Matn", verified: true, rating: null }],
      }),
    );
    expect(verifiedHtml).toContain("Tasdiqlangan xaridor");
  });

  it("rating bo'lmasa yulduzlar chiqmaydi; rating=4 da 4 ta to'liq va 1 ta bo'sh yulduz chiqadi", () => {
    const noRatingHtml = renderToStaticMarkup(
      React.createElement(ReviewsList, {
        reviews: [{ name: "Ali", text: "Yaxshi", rating: null }],
      }),
    );
    expect(noRatingHtml).not.toContain("yulduz");
    expect(noRatingHtml).not.toContain("fill-amber-400");

    const ratedHtml = renderToStaticMarkup(
      React.createElement(ReviewsList, {
        reviews: [{ name: "Ali", text: "Yaxshi", rating: 4 }],
      }),
    );
    const expectedLabel = t("landing.ratingLabel", { rating: 4 });
    expect(expectedLabel).toBe("4 / 5 yulduz");
    expect(ratedHtml).toContain('role="img"');
    expect(ratedHtml).toContain(`aria-label="${expectedLabel}"`);

    const filledCount = (ratedHtml.match(/fill-amber-400/g) ?? []).length;
    const emptyCount = (ratedHtml.match(/text-slate-300/g) ?? []).length;
    expect(filledCount).toBe(4);
    expect(emptyCount).toBe(1);
  });
});
