import { expect, test } from "@playwright/test";

test.describe("M18 — Pilotga tayyorlik kartasi (/admin/sellers)", () => {
  test("unauthenticated visitor is redirected to /admin/login", async ({
    page,
  }) => {
    await page.goto("/admin/sellers/test");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("authenticated admin sees 10 readiness checks and matching problem badge on /admin/sellers", async ({
    context,
    page,
    baseURL,
  }) => {
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies([
      {
        name: "sellera_e2e_admin",
        value: "1",
        domain: url.hostname,
        path: "/",
      },
    ]);

    await page.goto("/admin/sellers/test");
    const card = page.getByTestId("seller-readiness");
    await expect(card).toBeVisible();

    const rows = card.locator("ol > li");
    await expect(rows).toHaveCount(10);

    await expect(
      rows.filter({ hasText: "Voronka faol" }),
    ).toContainText("✅");
    await expect(
      rows.filter({ hasText: "Sotuvchi rekvizitlari" }),
    ).toContainText("✅");
    await expect(
      rows.filter({ hasText: "Telegram guruhi ulangan" }),
    ).toContainText("ixtiyoriy");

    const rowTexts = await rows.allInnerTexts();
    const nonOkCount = rowTexts.filter((txt) => !txt.includes("✅")).length;
    expect(nonOkCount).toBeGreaterThan(0);

    await page.goto("/admin/sellers");
    await expect(page.getByText("Test do'kon")).toBeVisible();
    await expect(
      page.getByText(`${nonOkCount} muammo`),
    ).toBeVisible();
  });
});
