import { expect, test, type Page } from "@playwright/test";

async function expectNoSideScroll(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
  ).toBe(false);
}

test.describe("Sotuvchi sahifasini o'zi yaratadi (kabinet)", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: "sellera_e2e_seller", value: "1", url: baseURL! }]);
  });

  test("ro'yxat → yangi sahifa formasi", async ({ page }) => {
    await page.goto("/kabinet/voronkalar");
    await page.getByRole("link", { name: "Yangi sahifa" }).click();
    await expect(page.getByLabel("Mahsulot nomi")).toBeVisible();
    await expect(page.getByLabel("Narxi, so'm", { exact: true })).toBeVisible();
    await expectNoSideScroll(page);
  });

  test("tahrir: Telegram'siz ham yoqish ochiq, saqlanmagan o'zgarishda yopiq", async ({ page }) => {
    await page.goto("/kabinet/voronkalar/test-mahsulot");
    await expect(page.getByRole("button", { name: "Sahifani yoqish" })).toBeEnabled();
    await expect(page.getByText("Yoqish uchun qoldi")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Saqlash", exact: true })).toBeDisabled();

    const packs = page.locator("fieldset");
    const before = await packs.count();
    await page.getByRole("button", { name: "Paket qo'shish" }).click();
    await expect(packs).toHaveCount(before + 1);
    await expect(page.getByRole("button", { name: "Sahifani yoqish" })).toBeDisabled();
    await expect(page.getByText("Saqlanmagan o'zgarish bor")).toBeVisible();
    await expect(page.getByRole("button", { name: "Saqlash", exact: true })).toBeEnabled();
    await expectNoSideScroll(page);
  });

  test("yig'ilgan bo'limda bo'sh maydon qolsa, saqlashda o'zi ochiladi", async ({ page }) => {
    await page.goto("/kabinet/voronkalar/test-mahsulot");
    const summary = page.locator("summary").filter({ hasText: "Afzalliklari" });
    const field = page.locator("#be-0-t");
    await expect(field).toBeHidden();
    await summary.click();
    await field.fill("");
    await summary.click();
    await expect(field).toBeHidden();
    await page.getByRole("button", { name: "Saqlash", exact: true }).first().click();
    await expect(field).toBeVisible();
  });

  test("oldindan ko'rish ochiladi, boshqa do'kon sahifasi 404", async ({ page }) => {
    await page.goto("/kabinet/voronkalar/test-mahsulot/korish");
    await expect(page.getByText("Oldindan ko'rish. Forma ishlamaydi.")).toBeVisible();
    await page.goto("/kabinet/voronkalar/namuna");
    await expect(page.getByText("404")).toBeVisible();
  });
});
