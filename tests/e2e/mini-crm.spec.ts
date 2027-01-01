import { expect, test } from "./test";

test.describe("Mini CRM (/kabinet/buyurtmalar)", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    const url = new URL(baseURL ?? "http://127.0.0.1:3000");
    await context.addCookies([
      { name: "sellera_e2e_seller", value: "1", domain: url.hostname, path: "/" },
    ]);
  });

  test("bo'limlar, amallar va izoh 390 px da ishlaydi", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/kabinet/buyurtmalar");
    const tabs = page.getByRole("navigation", { name: "Buyurtma bo'limlari" });
    await tabs.getByRole("link", { name: /Yangi/ }).click();
    await expect(page).toHaveURL(/tab=new/);
    await expect(page.getByText("#1001")).toBeVisible();
    await tabs.getByRole("link", { name: /Tasdiqlangan/ }).click();
    await expect(page.getByText("Bu yerda buyurtma yo'q")).toBeVisible();

    await page.goto("/kabinet/buyurtmalar/1001");
    await page.getByRole("button", { name: "Bekor qilish" }).click();
    await expect(page.getByRole("button", { name: "Javob bermadi" })).toBeVisible();
    await page.getByRole("button", { name: "Orqaga", exact: true }).click();
    await page.getByRole("button", { name: "Tasdiqlash" }).click();
    await expect(page.getByRole("button", { name: "Ha", exact: true })).toBeVisible();
    await expect(page.getByLabel("Keyinroq qo'ng'iroq qilish")).toBeVisible();
    await expect(page.getByRole("button", { name: "Izohni saqlash" })).toBeDisabled();
    await page.getByLabel(/Izoh \(mijoz/).fill("sovg'aga olyapti");
    await expect(page.getByRole("button", { name: "Izohni saqlash" })).toBeEnabled();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("to'langan buyurtma bekor qilinsa pulni qaytarish aytiladi", async ({ page }) => {
    await page.goto("/kabinet/buyurtmalar/1003");
    await expect(page.getByText(/pulni mijozga o'zingiz qaytaring/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Bekor qilish" }).click();
    await expect(page.getByText(/199 000 so'm to'lagan. Bekor qilsangiz/)).toBeVisible();

    await page.goto("/kabinet/buyurtmalar/1004");
    await expect(page.getByText("(to'langan)")).toBeVisible();
    await expect(page.getByText("Mijoz 199 000 so'm to'lagan", { exact: true })).toBeVisible();
    await expect(page.getByText(/Pulni mijozga o'zingiz qaytaring/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Bekor qilish" })).toHaveCount(0);

    await page.goto("/kabinet/buyurtmalar/1001");
    await page.getByRole("button", { name: "Bekor qilish" }).click();
    await expect(page.getByText("Nega bekor qilinyapti?", { exact: true })).toBeVisible();
  });

  test("jo'natilgan buyurtmada faqat yetkazildi va qaytdi", async ({ page }) => {
    await page.goto("/kabinet/buyurtmalar/1002");
    await expect(page.getByRole("button", { name: "Yetkazildi" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Qaytdi" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tasdiqlash" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Bekor qilish" })).toHaveCount(0);
  });
});

test("kechikkan qo'ng'iroqlar filtri qidiruvni saqlaydi", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "sellera_e2e_seller", value: "1", url: baseURL! }]);
  await page.goto("/kabinet/buyurtmalar?tab=callback&q=1001");
  await page.getByRole("link", { name: "Faqat kechikkan qo'ng'iroqlar" }).click();
  await expect(page).toHaveURL(/overdue=1/);
  await expect(page.getByRole("searchbox")).toHaveValue("1001");
  await page.getByRole("link", { name: "Barcha qayta qo'ng'iroqlar" }).click();
  await expect(page).not.toHaveURL(/overdue=1/);
});

test("qaytarish qaydi summani va tasdiqni tekshiradi", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "sellera_e2e_seller", value: "1", url: baseURL! }]);
  await page.goto("/kabinet/buyurtmalar/1004");
  await page.getByText("Qaytarilgan pulni qayd qilish", { exact: true }).click();
  const amount = page.getByLabel(/Jami qaytarilgan summa/);
  const save = page.getByRole("button", { name: "Qaydni saqlash" });
  await amount.fill("200000");
  await expect(save).toBeDisabled();
  await amount.fill("100000");
  await page.getByRole("checkbox", { name: /Qaytargan jami summam/ }).check();
  await expect(save).toBeEnabled();
  await amount.fill("90000");
  await expect(save).toBeDisabled();
  await page.goto("/kabinet/buyurtmalar/1002");
  await page.getByRole("button", { name: "Yetkazildi" }).click();
  await expect(page.getByText(/#1002 buyurtma uchun 199 000 so'm olindimi/)).toBeVisible();
});
