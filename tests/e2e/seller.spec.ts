import { expect, test } from "@playwright/test";

test.describe("Seller cabinet (/kabinet)", () => {
  test("unauthenticated visitor is redirected to /kabinet/login", async ({
    page,
  }) => {
    await page.goto("/kabinet");
    await expect(page).toHaveURL(/\/kabinet\/login/);
    await expect(page.getByRole("button", { name: /Kirish/i })).toBeVisible();
  });

  test("authenticated seller sees own orders and gets 404 for another store order", async ({
    context,
    page,
    baseURL,
  }) => {
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies([
      {
        name: "sellera_e2e_seller",
        value: "1",
        domain: url.hostname,
        path: "/",
      },
    ]);

    await page.goto("/kabinet");
    await expect(
      page.getByText("E2E Sotuvchi Do'koni", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("#1001")).toBeVisible();

    await page.goto("/kabinet/buyurtmalar/1001");
    await expect(page.getByText("Buyurtma #1001")).toBeVisible();
    await expect(page.getByText("Alisher Valiyev")).toBeVisible();

    await page.goto("/kabinet/buyurtmalar/9999");
    await expect(page.getByText("404")).toBeVisible();
    await expect(page.getByText("#9999")).not.toBeVisible();

    await page.goto("/kabinet/voronkalar");
    await expect(page.locator('a[href="/shop/test-mahsulot"]')).toBeVisible();

    await page.goto("/kabinet/sozlamalar");
    await expect(page.getByText("e2e-seller@sellera.test")).toBeVisible();
  });
});
