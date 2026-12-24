import { expect, test } from "@playwright/test";

test("parolni unutdim: email → bot kodi → yangi parol → kabinet", async ({ page }) => {
  await page.goto("/kabinet/login");
  await page.getByRole("link", { name: "Parolni unutdingizmi?" }).click();
  await expect(page.getByRole("heading", { name: "Parolni tiklash" })).toBeVisible();
  await page.getByRole("textbox", { name: "Email" }).fill("egasi@example.com");
  await page.getByRole("button", { name: "Davom etish" }).click();

  const bot = page.getByRole("link", { name: "Telegram botni ochish" });
  await expect(bot).toHaveAttribute("href", /^https:\/\/t\.me\/\w+\?start=rst_[A-Za-z0-9_-]{32}$/);
  // Telegram'dan qaytganda sahifa qayta yuklansa ham 2-qadam qoladi
  await page.reload();
  await expect(bot).toBeVisible();

  await page.getByLabel("Botdagi kod").fill("000000");
  await page.getByLabel(/^Yangi parol/).fill("juda-maxfiy-parol");
  await page.getByRole("button", { name: "Yangi parolni saqlash" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Kod noto'g'ri" })).toBeVisible();

  await page.getByLabel("Botdagi kod").fill("123456");
  await page.getByRole("button", { name: "Yangi parolni saqlash" }).click();
  await expect(page).toHaveURL(/\/kabinet$/, { timeout: 15_000 });
});
