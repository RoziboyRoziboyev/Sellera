import { expect, test, type Page } from "@playwright/test";
import { APP_URL } from "./env";
import { createShop, exec, login, newBuyer, newPhone, sql } from "./helpers";

// 1x1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const save = (page: Page) => page.getByRole("button", { name: "Saqlash", exact: true }).click();

async function sideScroll(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("egasi: qoralama → xatolar o'z joyida → oldindan ko'rish → yoqish → bir xil summa", async ({ browser }) => {
  const shop = createShop();
  // Yangi do'kon: rekvizitlar oldingi sahifadan ko'chib kelmasin
  exec(`update funnels set content = content - 'seller' where id = '${shop.funnelId}'`);
  const owner = await login(browser, shop.owner);
  const page = await owner.newPage();

  await page.goto("/kabinet/voronkalar/yangi");
  await page.locator("#new-name").fill(`Choynak ${shop.slug}`);
  await page.locator("#new-price").fill("150000");
  await page.locator("#new-delivery").fill("25000");
  await page.getByRole("button", { name: "Davom etish" }).click();
  await expect(page.locator("#ed-name")).toBeVisible({ timeout: 15_000 });
  const slug = page.url().split("/").pop()!;
  const row = () =>
    sql<{ id: string; status: string }>(`select id, status from funnels where slug = '${slug}' and workspace_id = '${shop.id}'`)[0];
  expect(row().status).toBe("draft");

  // Nima yetishmasligi nomi bilan aytiladi, yoqish yopiq
  await expect(page.getByText(/Kamida bitta rasm yuklang/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sahifani yoqish" })).toBeDisabled();
  await page.locator("#ed-s-legalName").fill("YaTT Sinov");
  await page.locator("#ed-s-address").fill("Toshkent, 1-uy");
  await page.locator("#ed-s-email").fill("sinov@integration.test");
  await page.locator("#ed-s-phone").fill("+998 12 345 67 89");
  await expect(page.getByText(/Sotuvchi ma'lumotlarini to'liq yozing: .*Qaytarish tartibi/)).toBeVisible();
  await page.locator("#ed-s-return").fill("7 kun ichida qaytariladi.");

  // Noto'g'ri telefon: xato shu maydon ostida, fokus ham o'sha yerda
  await save(page);
  await expect(page.locator("#ed-s-phone-error")).toContainText("mobil raqamini");
  await expect(page.locator("#ed-s-phone")).toBeFocused();
  await page.locator("#ed-s-phone").fill("+998 90 123 45 67");
  await expect(page.locator("#ed-s-phone-error")).toHaveCount(0);

  // Buzuq rasm yaxshisini to'xtatmaydi, fayl nomi ko'rinadi
  await page.locator("input[type=file]").setInputFiles([
    { name: "buzuq.png", mimeType: "image/png", buffer: Buffer.from("rasm emas") },
    { name: "yaxshi.png", mimeType: "image/png", buffer: PNG },
  ]);
  await expect(page.getByRole("alert").filter({ hasText: "buzuq.png" })).toBeVisible();
  await expect(page.getByRole("main").getByText("Asosiy", { exact: true })).toBeVisible();

  // Ikkinchi paket: narxsiz saqlanmaydi, takror son o'z maydonida ko'rinadi
  await page.getByRole("button", { name: "Paket qo'shish" }).click();
  await save(page);
  await expect(page.locator("#of-1-price")).toBeFocused();
  await page.locator("#of-1-price").fill("270000");
  await page.locator("#of-1-qty").fill("1");
  await save(page);
  await expect(page.locator("#of-1-qty-error")).toContainText("ikki marta");
  await page.locator("#of-1-qty").fill("2");
  await page.locator("#ed-old").fill("100000");
  await save(page);
  await expect(page.locator("#ed-old-error")).toContainText("Eski narx");
  await page.locator("#ed-old").fill("");

  // Yig'ilgan bo'limdagi maydon: bo'sh joydan iborat afzallik brauzerdan o'tadi, serverdan o'tmaydi
  const benefits = page.locator("details", { hasText: "Afzalliklari" });
  await benefits.locator("summary").click();
  await benefits.getByRole("button", { name: "Afzallik qo'shish" }).click();
  const last = benefits.locator("input[id$='-t']").last();
  const id = (await last.getAttribute("id"))!;
  await last.fill("  ");
  await page.locator(`#${id.replace(/-t$/, "-x")}`).fill("Matn");
  await save(page);
  await expect(page.locator(`#${id}-error`)).toHaveText("Bo'sh qolmasin");
  await expect(last).toBeFocused();
  await last.fill("Issiq saqlaydi");
  await save(page);
  await expect(page.getByText("Saqlandi", { exact: true })).toBeVisible();
  expect(await sideScroll(page)).toBeLessThanOrEqual(0);

  // Qoralama faqat egasiga ko'rinadi
  const buyer = await newBuyer(browser);
  const shopPage = await buyer.newPage();
  await shopPage.goto(`/shop/${slug}`);
  await expect(shopPage.getByText(`Choynak ${shop.slug}`)).toHaveCount(0);
  await expect(shopPage.locator("#order-form")).toHaveCount(0);
  const draftLead = await buyer.request.post("/api/v1/orders", {
    data: {
      funnelId: row().id, offerId: sql<{ id: string }>(`select id from funnel_offers where funnel_id = '${row().id}' limit 1`)[0].id,
      idempotencyKey: "qoralama-sinovi", name: "Sinov", phone: newPhone(),
    },
  });
  expect(draftLead.status()).toBe(404);
  await page.goto(`/kabinet/voronkalar/${slug}/korish`);
  await expect(page.getByText("Oldindan ko'rish. Forma ishlamaydi.")).toBeVisible();
  await expect(page.getByText("150 000 so'm").first()).toBeVisible();
  await expect(page.getByText("25 000 so'm").first()).toBeVisible();
  expect(await sideScroll(page)).toBeLessThanOrEqual(0);

  // Yoqish: Telegram ham, Atmos ham ulanmagan
  await page.goto(`/kabinet/voronkalar/${slug}`);
  await page.getByRole("button", { name: "Sahifani yoqish" }).click();
  await expect.poll(() => row().status).toBe("active");

  // Ikkinchi paket: sahifa = checkout = buyurtma
  await shopPage.goto(`/shop/${slug}`);
  await expect(shopPage.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
  await shopPage.getByTestId("offer-card-1").click();
  await expect(shopPage.locator("#order-form").getByText("270 000 so'm")).toBeVisible();
  await shopPage.locator("#customer-name").fill("Aziza");
  await shopPage.locator("#customer-phone").fill(`+${newPhone()}`);
  await shopPage.locator("#order-form button[type=submit]").click();
  await expect(shopPage).toHaveURL(/\/checkout\?t=/);
  await expect(shopPage.getByTestId("method-card-cod")).toContainText("295 000 so'm");
  await expect(shopPage.getByText("25 000 so'm", { exact: true })).toBeVisible();
  await expect(shopPage.getByTestId("method-card-atmos_full")).toHaveCount(0);
  await shopPage.getByTestId("region-select").click();
  await shopPage.getByRole("option", { name: "Toshkent shahri" }).click();
  await shopPage.getByTestId("district-select").click();
  await shopPage.getByRole("option").first().click();
  await shopPage.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();
  await expect(shopPage).toHaveURL(/\/result\?t=/);
  expect(
    sql(`select quantity, subtotal_tiyin, delivery_fee_tiyin, total_tiyin, cod_tiyin, stage from orders where funnel_id = '${row().id}'`),
  ).toEqual([
    { quantity: 2, subtotal_tiyin: 27_000_000, delivery_fee_tiyin: 2_500_000, total_tiyin: 29_500_000, cod_tiyin: 29_500_000, stage: "placed" },
  ]);
});

test("operator mahsulot sahifasini ocholmaydi va o'zgartira olmaydi", async ({ browser }) => {
  const shop = createShop({ status: "draft" });
  const operator = await login(browser, shop.operators[0]);
  const page = await operator.newPage();
  for (const path of [`/kabinet/voronkalar/${shop.slug}`, `/kabinet/voronkalar/${shop.slug}/korish`, "/kabinet/voronkalar/yangi"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/kabinet\/buyurtmalar$/);
  }
  const upload = await operator.request.post("/api/kabinet/upload", {
    headers: { origin: APP_URL },
    multipart: { funnelId: shop.funnelId, file: { name: "a.png", mimeType: "image/png", buffer: PNG } },
  });
  expect(upload.status()).toBe(401);
  expect(sql(`select status from funnels where id = '${shop.funnelId}'`)).toEqual([{ status: "draft" }]);
});
