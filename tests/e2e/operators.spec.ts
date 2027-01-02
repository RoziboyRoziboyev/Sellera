import { expect, test } from "./test";

test.describe("M37 — operator akkauntlari", () => {
  test("operator sees only orders and is sent back from other sections", async ({ context, page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await context.addCookies([{ name: "sellera_e2e_seller", value: "operator", url: baseURL! }]);
    for (const path of ["/kabinet", "/kabinet/sozlamalar", "/kabinet/ulanishlar", "/kabinet/voronkalar", "/kabinet/reklama"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/kabinet\/buyurtmalar$/);
    }
    await expect(page.locator('a[href="/kabinet/ulanishlar"]')).toHaveCount(0);
    await expect(page.locator('a[href="/kabinet/parol"]').first()).toBeAttached();
    await page.goto("/kabinet/buyurtmalar/1001");
    await expect(page.getByText("Buyurtma #1001").first()).toBeVisible();
  });

  test("owner sees the operators card without horizontal overflow", async ({ context, page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await context.addCookies([{ name: "sellera_e2e_seller", value: "1", url: baseURL! }]);
    await page.goto("/kabinet/sozlamalar");
    await expect(page.getByText("Operatorlar", { exact: true })).toBeVisible();
    await expect(page.getByText("3 tadan 0 tasi band")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test("egasi xodim bo'yicha takrorlanmagan amallarni ko'radi", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "sellera_e2e_seller", value: "1", url: baseURL! }]);
  await page.goto("/kabinet");
  await expect(page.getByTestId("activity")).toContainText("operator@example.test");
  await expect(page.getByTestId("activity").locator("dd").nth(2)).toHaveText("1");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV yuklash" }).click();
  expect((await download).suggestedFilename()).toMatch(/^sellera-operators-.*\.csv$/);
});
