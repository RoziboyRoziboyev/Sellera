import { expect, test } from "@playwright/test";

test.describe("M1 — Landing (/shop/[slug])", () => {
  test("renders mobile landing page, tracks visit beacon, and preserves UTM + fb_ad_id", async ({
    page,
    context,
  }) => {
    const visitPromise = page.waitForRequest(
      (req) =>
        req.url().includes("/api/v1/visits") && req.method() === "POST",
    );
    const visitResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/visits") && res.request().method() === "POST",
    );

    const response = await page.goto(
      "/shop/test?utm_source=fb&utm_medium=paid&utm_campaign=Watch_Dec&fb_ad_id=ad_999&fbclid=IwAR123test",
    );
    expect(response?.status()).toBe(200);

    await expect(
      page.getByRole("heading", { name: /Ultra Watch 9/i }),
    ).toBeVisible();
    await expect(page.getByText("199 000 so'm").first()).toBeVisible();
    await expect(page.getByText("350 000 so'm")).toBeVisible();
    await expect(page.getByText("-43%").first()).toBeVisible();
    await expect(page.getByTestId("stock-badge")).toContainText("14");
    await expect(page.getByTestId("countdown-timer")).toBeVisible();

    await expect(page.getByText("2 + 1 sovg'a").first()).toBeVisible();

    // OfferSelector native radio + ekran o'quvchi va klaviatura navigatsiyasi
    const radioGroup = page.getByRole("radiogroup", {
      name: "Paketni tanlang",
    });
    await expect(radioGroup).toBeVisible();
    const radios = radioGroup.getByRole("radio");
    await expect(radios).toHaveCount(3);
    await expect(radios.nth(2)).toBeChecked();

    await radios.nth(2).focus();
    await page.keyboard.press("ArrowUp");
    await expect(radios.nth(1)).toBeChecked();
    await expect(
      page.locator("#order-form").getByText("349 000 so'm"),
    ).toBeVisible();

    await page.keyboard.press("ArrowUp");
    await expect(radios.nth(0)).toBeChecked();
    await expect(
      page.locator("#order-form").getByText("199 000 so'm"),
    ).toBeVisible();

    await page.getByTestId("offer-card-2").click();
    await expect(
      page.locator("#order-form").getByText("349 000 so'm"),
    ).toBeVisible();
    await page.getByTestId("offer-card-1").click();
    await expect(
      page.locator("#order-form").getByText("199 000 so'm"),
    ).toBeVisible();

    await expect(page.getByText("Sellera bilan yaratilgan")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    const visitReq = await visitPromise;
    const visitRes = await visitResponsePromise;
    expect(visitRes.status()).toBe(204);
    const visitBody = JSON.parse(visitReq.postData() ?? "{}") as {
      funnelId?: string;
      visitorId?: string;
      utm?: { campaign?: string };
      fbAdId?: string;
    };
    expect(visitBody.visitorId).toBeTruthy();
    expect(visitBody.utm?.campaign).toBe("Watch_Dec");
    expect(visitBody.fbAdId).toBe("ad_999");

    const storedRaw = await page.evaluate(() =>
      window.sessionStorage.getItem("sellera_attribution"),
    );
    expect(storedRaw).toBeTruthy();
    const stored = JSON.parse(storedRaw ?? "{}") as {
      utm?: { source?: string; campaign?: string };
      fb?: { adId?: string; fbc?: string; fbp?: string };
    };
    expect(stored.utm?.source).toBe("fb");
    expect(stored.utm?.campaign).toBe("Watch_Dec");
    expect(stored.fb?.adId).toBe("ad_999");
    expect(stored.fb?.fbc).toMatch(/^fb\.1\.\d+\.IwAR123test$/);
    expect(stored.fb?.fbp).toMatch(/^fb\.1\.\d+\.\d+$/);

    const cookies = await context.cookies();
    const names = new Set(cookies.map((c) => c.name));
    expect(names.has("visitor_id")).toBe(true);
    expect(names.has("_fbp")).toBe(true);
    expect(names.has("_fbc")).toBe(true);
  });

  test("renders 404 not-found page for unknown or inactive funnel slug", async ({
    page,
  }) => {
    let visitFired = false;
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/visits")) {
        visitFired = true;
      }
    });

    const response = await page.goto("/shop/non-existent-funnel");
    // Next.js 16 cacheComponents (PPR) streams the static shell (200) and renders not-found + noindex;
    // non-PPR responses return HTTP 404 directly.
    expect([200, 404]).toContain(response?.status());
    await expect(page.getByText("404", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Sahifa topilmadi" }),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/i,
    );
    expect(visitFired).toBe(false);
  });

  test("pastdagi buyurtma paneli ekran chetiga yopishadi", async ({ page }) => {
    await page.goto("/shop/test");
    const gap = await page
      .getByTestId("sticky-cta-button")
      .evaluate((el) => window.innerHeight - el.closest(".fixed")!.getBoundingClientRect().bottom);
    expect(gap).toBe(0);
  });
});
