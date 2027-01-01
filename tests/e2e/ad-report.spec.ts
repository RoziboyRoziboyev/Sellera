import { expect, test } from "./test";

test.describe("Reklama tahlili", () => {
  test("kirmagan odam ko'rmaydi", async ({ page }) => {
    await page.goto("/kabinet/reklama");
    await expect(page).toHaveURL(/\/kabinet\/login/);
    await page.goto("/admin/reklama");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  for (const [path, cookie] of [
    ["/kabinet/reklama", "sellera_e2e_seller"],
    ["/admin/reklama", "sellera_e2e_admin"],
  ]) {
    test(`${path}: kampaniya va e'lon kesimi, telefonda sahifa siljimaydi`, async ({
      context,
      page,
      baseURL,
    }) => {
      const url = new URL(baseURL ?? "http://127.0.0.1:3000");
      await context.addCookies([
        { name: cookie, value: "1", domain: url.hostname, path: "/" },
      ]);
      await page.goto(path);
      const rows = page.getByTestId("ad-report").locator("tbody tr");
      await expect(rows).toHaveCount(3);
      await expect(rows.first()).toContainText("Soat | Video");
      await expect(rows.last()).toContainText("Qaysi reklamadan kelgani noma'lum");
      // Telefonda jadval o'rnida ro'yxat: "Yetkazilgan" ustuni ham ekranga sig'adi
      const cards = page.getByTestId("ad-report-list").locator("> li");
      await expect(cards).toHaveCount(4);
      await expect(cards.first()).toBeVisible();
      await expect(rows.first()).toBeHidden();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      await page.getByRole("link", { name: "E'lonlar" }).click();
      await expect(rows.first()).toContainText("Video 1");
    });
  }
});

test("reklama sarfi qatorlar orasida aralashmaydi", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "sellera_e2e_seller", value: "1", url: baseURL! }]);
  await page.goto("/kabinet/reklama");
  await page.getByText("Reklama xarajatlarini hisoblash").click();
  await page.getByLabel("Reklama sarfi").fill("100000");
  await expect(page.getByText("13,93×")).toBeVisible();
  await page.getByLabel("Hisobot qatori").selectOption({ index: 1 });
  await expect(page.getByLabel("Reklama sarfi")).toHaveValue("");
  await page.getByLabel("Reklama sarfi").fill("100000");
  await expect(page.getByText("11,94×")).toBeVisible();
});
