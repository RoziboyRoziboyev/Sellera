import { expect, test, type Page } from "@playwright/test";

async function expectNoSideScroll(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
  ).toBe(false);
}

test.describe("Ro'yxatdan o'tish (/royxatdan-otish)", () => {
  test("yopiq paytda Telegram'ga olib boradi, API rad etadi", async ({ page, request, baseURL }) => {
    await page.goto("/royxatdan-otish");
    await expect(page.getByRole("link", { name: "Telegram'da yozish" })).toHaveAttribute(
      "href",
      /^https:\/\/t\.me\/roziboy_marketolog/,
    );
    const res = await request.post("/api/kabinet/signup", {
      headers: { origin: baseURL! },
      data: { name: "Ali", shopName: "Ali Shop", email: "a@example.com", accepted: true },
    });
    expect(res.status()).toBe(403);
  });

  test("forma → bot → parol → kabinet", async ({ page, context, request, baseURL }) => {
    await context.addCookies([
      { name: "sellera_e2e_signup", value: "1", url: baseURL! },
    ]);
    await page.goto("/royxatdan-otish");
    await expect(page.locator("[data-step=form]")).toBeVisible();
    await expectNoSideScroll(page);

    await page.getByLabel("Ismingiz").fill("Dilshod");
    await page.getByLabel("Do'kon nomi").fill("Dilshod Shop");
    await page.getByLabel(/^Email/).fill("dilshod@example.com");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Davom etish" }).click();

    const bot = page.getByRole("link", { name: "Telegram botni ochish" });
    await expect(bot).toBeVisible();
    await expectNoSideScroll(page);
    const token = new URL((await bot.getAttribute("href"))!).searchParams
      .get("start")!
      .replace(/^reg_/, "");

    // Telefonda Telegram'dan qaytganda sahifa qayta yuklanishi mumkin
    await page.reload();
    await expect(page.getByText("Tasdiqlashni kutyapmiz...")).toBeVisible();
    await expect(bot).toHaveAttribute("href", new RegExp(`reg_${token}$`));

    const verified = await request.post(`/api/e2e/signup-verify?token=${token}`);
    expect(await verified.json()).toEqual({ ok: true });

    await expect(page.getByLabel("Parol (kamida 10 ta belgi)")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel(/^Email/)).toHaveValue("dilshod@example.com");
    await page.getByLabel("Parol (kamida 10 ta belgi)").fill("juda-maxfiy-parol");
    await page.getByRole("button", { name: "Do'konni ochish" }).click();

    await expect(page).toHaveURL(/\/kabinet$/, { timeout: 15_000 });
    await expectNoSideScroll(page);
  });
});
