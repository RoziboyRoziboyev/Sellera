import { expect, test } from "@playwright/test";

test.describe("Bosh sahifa (/)", () => {
  test("ochiladi, h1 ko'rinadi, CTA va namuna havolalari to'g'ri, 360px da gorizontal skroll yo'q", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Reklamadan kelgan har bir lid — sotuvga",
      }),
    ).toBeVisible();

    const primaryCta = page
      .getByRole("link", { name: "Sinov davriga yozilish" })
      .first();
    await expect(primaryCta).toBeVisible();
    const href = await primaryCta.getAttribute("href");
    expect(href).toMatch(/^https:\/\/t\.me\/roziboy_marketolog\?text=/);
    expect(await primaryCta.getAttribute("target")).toBe("_blank");
    expect(await primaryCta.getAttribute("rel")).toBe("noopener");

    const sampleLink = page.getByRole("link", { name: "Namunani ko'rish" });
    await expect(sampleLink).toHaveAttribute("href", "/shop/namuna");

    const hasHorizontalScroll = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalScroll).toBe(false);
  });

  test("Kirish tugmasi va /login sotuvchi kirish sahifasiga olib boradi", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Kirish", exact: true }).click();
    await expect(page).toHaveURL(/\/kabinet\/login$/);
    await expect(page.getByRole("button", { name: "Kirish" })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sinov davriga yozilish" }),
    ).toHaveAttribute("href", /^https:\/\/t\.me\//);

    await page.goto("/login");
    await expect(page).toHaveURL(/\/kabinet\/login$/);
  });

  test("robots.txt va sitemap.xml to'g'ri javob beradi", async ({ request }) => {
    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Disallow: /shop/*/checkout");
    expect(robotsText).toContain("Disallow: /shop/*/result");
    expect(robotsText).toContain("Disallow: /api");

    const sitemapRes = await request.get("/sitemap.xml");
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain("/oferta");
    expect(sitemapText).toContain("/maxfiylik");
  });
});
