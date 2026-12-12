import { describe, expect, it } from "vitest";
import { serializeJsonForScript } from "@/components/shop/PixelScript";
import {
  computeCapiValue,
  parseMetaPixelCurrency,
} from "@/lib/integrations/meta-capi";
import {
  buildPixelMonetaryParams,
  buildViewContentPayload,
  computeMetaValue,
} from "@/lib/integrations/meta-currency";
import { fromSoum } from "@/lib/money";

describe("serializeJsonForScript", () => {
  it("escapes </script>, angle brackets, and ampersands safely while remaining valid JSON", () => {
    const payload = {
      content_name: 'Watch </script><script>alert("xss")</script> & Co',
      value: 199000,
    };
    const serialized = serializeJsonForScript(payload);

    expect(serialized).not.toContain("</script>");
    expect(serialized).not.toContain("<script>");
    expect(serialized).toContain("\\u003c/script\\u003e");
    expect(JSON.parse(serialized)).toEqual(payload);
  });
});

describe("Meta Pixel & CAPI unified currency helpers", () => {
  it("computes identical USD value (199000 / 12500 = 15.92) for browser Pixel and CAPI", () => {
    const tiyin = fromSoum(199_000);
    const currencyCfg = parseMetaPixelCurrency({
      currency: "USD",
      usd_rate_uzs: 12_500,
    });

    expect(currencyCfg).toEqual({ currency: "USD", usdRateUzs: 12_500 });
    expect(buildPixelMonetaryParams(tiyin, currencyCfg)).toEqual({
      value: 15.92,
      currency: "USD",
    });

    const vc = buildViewContentPayload({
      productId: "prod-1",
      productName: "Aqlli soat",
      priceTiyin: tiyin,
      metaCurrency: currencyCfg,
    });
    expect(vc).toEqual({
      content_name: "Aqlli soat",
      content_ids: ["prod-1"],
      content_type: "product",
      value: 15.92,
      currency: "USD",
    });

    expect(
      computeCapiValue(tiyin, { currency: "USD", usd_rate_uzs: 12_500 }),
    ).toEqual({
      ok: true,
      currency: "USD",
      value: 15.92,
    });
  });

  it("omits value and currency (never falls back to UZS) when currency=USD without valid rate", () => {
    const tiyin = fromSoum(199_000);

    for (const raw of [
      { currency: "USD" },
      { currency: "USD", usd_rate_uzs: null },
      { currency: "USD", usd_rate_uzs: 0 },
      { currency: "USD", usd_rate_uzs: -500 },
      { currency: "USD", usd_rate_uzs: "invalid" },
    ]) {
      const currencyCfg = parseMetaPixelCurrency(raw);
      expect(currencyCfg).toEqual({ currency: "USD", usdRateUzs: null });
      expect(computeMetaValue(tiyin, currencyCfg).ok).toBe(false);
      expect(buildPixelMonetaryParams(tiyin, currencyCfg)).toEqual({});

      const vc = buildViewContentPayload({
        productId: "prod-1",
        productName: "Aqlli soat",
        priceTiyin: tiyin,
        metaCurrency: currencyCfg,
      });
      expect(vc).toEqual({
        content_name: "Aqlli soat",
        content_ids: ["prod-1"],
        content_type: "product",
      });
      expect("value" in vc).toBe(false);
      expect("currency" in vc).toBe(false);
    }
  });

  it("keeps UZS behavior unchanged", () => {
    const tiyin = fromSoum(199_000);
    const currencyCfg = parseMetaPixelCurrency({ currency: "UZS" });

    expect(currencyCfg).toEqual({ currency: "UZS" });
    expect(buildPixelMonetaryParams(tiyin, currencyCfg)).toEqual({
      value: 199_000,
      currency: "UZS",
    });
    expect(computeCapiValue(tiyin, { currency: "UZS" })).toEqual({
      ok: true,
      currency: "UZS",
      value: 199_000,
    });
  });
});
