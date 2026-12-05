import { describe, expect, it } from "vitest";
import {
  buildFbc,
  buildFbp,
  extractAttributionFromSearch,
  mergeAttribution,
} from "@/lib/tracking/attribution";

describe("attribution and Meta cookies", () => {
  it("extracts UTM and Meta fb_* parameters from query string", () => {
    const now = 1_765_000_000_000;
    const { utm, fb } = extractAttributionFromSearch(
      "?utm_source=fb&utm_medium=paid&utm_campaign=Watch_Dec&utm_content=video_3&utm_term=watch&fb_campaign_id=cmp1&fb_adset_id=set2&fb_ad_id=ad3&fbclid=IwAR_test_123",
      now,
    );

    expect(utm).toEqual({
      source: "fb",
      medium: "paid",
      campaign: "Watch_Dec",
      content: "video_3",
      term: "watch",
    });

    expect(fb).toEqual({
      campaignId: "cmp1",
      adsetId: "set2",
      adId: "ad3",
      fbclid: "IwAR_test_123",
      fbc: `fb.1.${now}.IwAR_test_123`,
    });
  });

  it("formats _fbc and _fbp according to Meta spec", () => {
    expect(buildFbc("abc123", 1700000000000)).toBe("fb.1.1700000000000.abc123");
    expect(buildFbp(1700000000000, "1234567890")).toBe(
      "fb.1.1700000000000.1234567890",
    );
  });

  it("preserves earlier UTM and fb_ad_id when navigating without query params", () => {
    const first = mergeAttribution(
      null,
      extractAttributionFromSearch(
        "?utm_source=fb&utm_campaign=Watch_Dec&fb_ad_id=ad_777",
        1000,
      ),
      "https://sellera.uz/shop/watch?utm_source=fb",
      1000,
    );

    const next = mergeAttribution(
      first,
      extractAttributionFromSearch("", 2000),
      "https://sellera.uz/shop/watch/checkout",
      2000,
    );

    expect(next.utm.source).toBe("fb");
    expect(next.utm.campaign).toBe("Watch_Dec");
    expect(next.fb.adId).toBe("ad_777");
    expect(next.landingUrl).toBe("https://sellera.uz/shop/watch/checkout");
  });
});
