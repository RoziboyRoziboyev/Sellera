import { expect, test } from "@playwright/test";

test.describe("Admin panel access protection & robots", () => {
  test("unauthenticated requests to /admin, /admin/orders, /admin/health redirect to /admin/login", async ({
    page,
  }) => {
    for (const path of ["/admin", "/admin/orders", "/admin/health"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/admin\/login/);
      await expect(
        page.getByRole("heading", { name: "Asoschi paneliga kirish" }),
      ).toBeVisible();
    }
  });

  test("/admin/login has noindex meta tag and no signup option", async ({
    page,
  }) => {
    const response = await page.goto("/admin/login");
    expect(response?.status()).toBe(200);

    const robotsMeta = await page
      .locator('head meta[name="robots"]')
      .first()
      .getAttribute("content");
    expect(robotsMeta).toContain("noindex");
    expect(robotsMeta).toContain("nofollow");

    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Parol")).toBeVisible();
    await expect(page.getByRole("button", { name: "Kirish" })).toBeVisible();
    await expect(page.locator("a[href*='signup'], a[href*='register']")).toHaveCount(0);
  });

  test("robots.txt disallows /admin and sitemap.xml excludes /admin", async ({
    request,
  }) => {
    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Disallow: /admin");

    const sitemapRes = await request.get("/sitemap.xml");
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).not.toContain("/admin");
  });

  test("unauthenticated requests to M11-B edit pages redirect to /admin/login", async ({
    page,
  }) => {
    for (const path of [
      "/admin/sellers/new",
      "/admin/funnels/test-mahsulot/content",
      "/admin/funnels/test-mahsulot/settings",
    ]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/admin\/login/);
    }
  });

  test("preview renders with noindex, disabled form, banner, and zero Pixel/visits requests", async ({
    page,
    context,
  }) => {
    await context.addCookies([
      {
        name: "sellera_e2e_admin",
        value: "1",
        domain: "127.0.0.1",
        path: "/",
      },
      {
        name: "sellera_e2e_admin",
        value: "1",
        domain: "localhost",
        path: "/",
      },
    ]);

    const visitRequests: string[] = [];
    const pixelRequests: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (url.includes("/api/v1/visits")) visitRequests.push(url);
      if (url.includes("fbevents.js") || url.includes("facebook.net")) {
        pixelRequests.push(url);
      }
    });

    const response = await page.goto("/admin/funnels/test/preview");
    expect(response?.status()).toBe(200);

    await expect(page.getByText("Bu oldindan ko'rish")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Buyurtma berish" }),
    ).toBeDisabled();

    const robotsContents = await page
      .locator('head meta[name="robots"]')
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("content") ?? ""),
      );
    expect(robotsContents.length).toBeGreaterThan(0);
    expect(robotsContents.some((c) => c.includes("noindex"))).toBe(true);

    // Sahifa yuklanishi tugagach Pixel va visits so'rovlari yo'qligini tekshirish
    await expect(page.locator("script[src*='fbevents.js']")).toHaveCount(0);
    expect(visitRequests).toEqual([]);
    expect(pixelRequests).toEqual([]);
  });

  test("seller detail shows Telegram, Meta, and read-only Atmos cards without leaking token in HTML", async ({
    page,
    context,
  }) => {
    await context.addCookies([
      {
        name: "sellera_e2e_admin",
        value: "1",
        domain: "127.0.0.1",
        path: "/",
      },
      {
        name: "sellera_e2e_admin",
        value: "1",
        domain: "localhost",
        path: "/",
      },
    ]);

    const response = await page.goto("/admin/sellers/test");
    expect(response?.status()).toBe(200);

    await expect(
      page.locator('[data-slot="card-title"]', { hasText: "Telegram guruh" }),
    ).toBeVisible();
    await expect(page.getByText("Meta Pixel va CAPI")).toBeVisible();
    await expect(page.getByText("Onlayn to'lov (Atmos)")).toBeVisible();
    await expect(page.getByText("Atmos shartnomadan keyin ulanadi.")).toBeVisible();

    const tokenInput = page.locator('input[name="capiToken"]');
    await expect(tokenInput).toHaveAttribute("type", "password");
    await expect(tokenInput).toHaveValue("");
  });
});
