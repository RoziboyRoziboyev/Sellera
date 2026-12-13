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
      .locator('meta[name="robots"]')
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
});
