import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildFbc,
  buildFbp,
  readCookie,
  readOrderAttribution,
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

describe("uzun fbclid va yopiq xotira", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("bir necha yuz belgili fbclid kesilmaydi, haddan uzuni tashlab yuboriladi", () => {
    const id = "IwZXh0".padEnd(420, "x");
    expect(extractAttributionFromSearch(`?fbclid=${id}`, 1).fb).toEqual({
      fbclid: id,
      fbc: `fb.1.1.${id}`,
    });
    expect(extractAttributionFromSearch(`?fbclid=${"x".repeat(1001)}`).fb).toEqual({});
  });

  it("sessionStorage yopiq bo'lsa belgilar manzil va cookie'dan olinadi", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new Error("SecurityError");
      },
      location: {
        search: "?utm_campaign=Dekabr&fb_ad_id=ad9&fbclid=abc",
        href: "https://sellera.uz/shop/x?utm_campaign=Dekabr",
      },
    });
    vi.stubGlobal("document", { cookie: "_fbp=fb.1.1.99; _fbc=fb.1.5.abc" });
    expect(readOrderAttribution()).toMatchObject({
      utm: { campaign: "Dekabr" },
      fb: { adId: "ad9", fbclid: "abc", fbp: "fb.1.1.99", fbc: "fb.1.5.abc" },
      landingUrl: "https://sellera.uz/shop/x?utm_campaign=Dekabr",
    });
  });

  it("buzilgan cookie xato bermaydi", () => {
    vi.stubGlobal("document", { cookie: "_fbc=fb.1.1.100%" });
    expect(readCookie("_fbc")).toBe("fb.1.1.100%");
  });
});
