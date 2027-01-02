import { expect, test, type Page } from "@playwright/test";
import { createLead, createShop, exec, holdTransaction, leadBody, newBuyer, newPhone, placeCod, sql, type Shop } from "./helpers";

const ordersOf = (shop: Shop) =>
  sql<{ id: string; number: number; stage: string; quantity: number; total_tiyin: number; customer_phone: string; customer_name: string }>(
    `select id, number, stage, quantity, total_tiyin, customer_phone, customer_name from orders where workspace_id = '${shop.id}' order by number`,
  );

async function openShop(page: Page, shop: Shop) {
  await page.goto(`/shop/${shop.slug}`);
  await expect(page.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
}

async function fillLead(page: Page, name: string, phone: string) {
  await page.locator("#customer-name").fill(name);
  await page.locator("#customer-phone").fill(`+${phone}`);
}

const submitLead = (page: Page) => page.locator("#order-form button[type=submit]").click();
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

async function inViewport(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  const width = page.viewportSize()!.width;
  expect(box, selector).not.toBeNull();
  expect(box!.x, selector).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, selector).toBeLessThanOrEqual(width);
}

for (const width of [360, 390, 430]) {
  test(`${width} px: sahifa, xatolar, manzil va natija sig'adi`, async ({ browser }) => {
    const shop = createShop({ deliverySoum: 25_000 });
    exec(`update products set name = 'Juda uzun nomli ko''p funksiyali elektr choynak, 2 litr, po''lat' where workspace_id = '${shop.id}';
      update funnel_offers set title = 'Ikkita olsangiz foydali oilaviy to''plam', badge = 'Eng ko''p olinadi' where workspace_id = '${shop.id}' and quantity = 2;`);
    const buyer = await newBuyer(browser, { viewport: { width, height: 740 }, hasTouch: true, isMobile: true });
    const page = await buyer.newPage();
    await openShop(page, shop);
    await noSideScroll(page);
    await page.getByTestId("offer-card-1").click();
    await expect(page.locator("#order-form").getByText("270 000 so'm")).toBeVisible();

    // Xato o'z maydoni ostida, fokus shu maydonda
    await submitLead(page);
    await expect(page.locator("#customer-name-error")).toContainText("Ismingizni yozing");
    await expect(page.locator("#customer-name")).toBeFocused();
    await page.locator("#customer-name").fill("Aziza");
    await page.locator("#customer-phone").fill("+998 12");
    await submitLead(page);
    await expect(page.locator("#customer-phone-error")).toBeVisible();
    await expect(page.locator("#customer-phone")).toBeFocused();
    await expect(page.locator("#customer-name-error")).toHaveCount(0);
    await expect(page.locator("#customer-phone")).toHaveAttribute("inputmode", "tel");
    expect(ordersOf(shop)).toHaveLength(0);

    // Klaviatura ochilgan balandlik: maydon va tugmaga yetib boriladi
    await page.setViewportSize({ width, height: 380 });
    await fillLead(page, "Aziza", newPhone());
    await page.locator("#order-form button[type=submit]").scrollIntoViewIfNeeded();
    await inViewport(page, "#customer-phone");
    await submitLead(page);
    await expect(page).toHaveURL(/\/checkout\?t=/);
    await page.setViewportSize({ width, height: 740 });

    const confirm = page.getByRole("button", { name: "Buyurtmani tasdiqlash" });
    await confirm.click();
    await expect(page.locator("#checkout-region-error")).toHaveText("Viloyatni tanlang");
    await page.getByTestId("region-select").click();
    await page.getByRole("option", { name: "Qoraqalpog'iston" }).or(page.getByRole("option").first()).first().click();
    await confirm.click();
    await expect(page.locator("#checkout-district-error")).toHaveText("Tumanni tanlang");
    await page.getByTestId("district-select").click();
    await page.getByRole("option").first().click();
    await noSideScroll(page);
    await confirm.click();
    await expect(page).toHaveURL(/\/result\?t=/);
    await noSideScroll(page);
    expect(ordersOf(shop)).toMatchObject([{ stage: "placed", quantity: 2, total_tiyin: 29_500_000 }]);
  });
}

test("ikki marta bosish va uzilgan javob: bazada bitta buyurtma", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const page = await buyer.newPage();
  await openShop(page, shop);
  const phone = newPhone();
  await fillLead(page, "Aziza", phone);

  // Server buyurtmani saqlaydi, lekin javob telefonga yetib kelmaydi
  await page.route("**/api/v1/orders", async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await submitLead(page);
  await expect(page.locator('#order-form [role="alert"]')).toBeVisible();
  expect(ordersOf(shop)).toHaveLength(1);

  await page.locator("#order-form button[type=submit]").dblclick();
  await expect(page).toHaveURL(/\/checkout\?t=/);
  expect(ordersOf(shop)).toHaveLength(1);

  // COD ham: javob uzildi, qayta bosildi
  await page.getByTestId("region-select").click();
  await page.getByRole("option", { name: "Toshkent shahri" }).click();
  await page.getByTestId("district-select").click();
  await page.getByRole("option").first().click();
  await page.route("**/pay", async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  const confirm = page.getByRole("button", { name: "Buyurtmani tasdiqlash" });
  await confirm.click();
  await expect(page.locator('main [role="alert"]').last()).toBeVisible();
  await confirm.click();
  await expect(page).toHaveURL(/\/result\?t=/);
  expect(ordersOf(shop)).toHaveLength(1);
  expect(sql(`select count(*)::int n from order_events where order_id = '${ordersOf(shop)[0].id}' and type = 'stage' and to_value = 'placed'`)).toEqual([{ n: 1 }]);
});

test("paketni ko'p almashtirgan xaridor to'silmaydi, yangi lid ham ochilmaydi", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const phone = newPhone();
  const statuses: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const res = await buyer.request.post("/api/v1/orders", {
      data: leadBody(shop, phone, { offerId: shop.offers[i % 2].id }),
      headers: { "x-forwarded-for": `10.77.0.${i + 1}` },
    });
    statuses.push(res.status());
  }
  expect(statuses).toEqual([201, 201, 201, 201, 201]);
  expect(ordersOf(shop)).toMatchObject([{ quantity: 1, total_tiyin: 15_000_000 }]);

  // Cheklov o'z joyida: buyurtma yakunlangach shu raqamdan yangi lid ochilmaydi
  const last = await createLead(buyer, shop, phone).catch((e: Error) => e);
  expect(last).not.toBeInstanceOf(Error);
  await placeCod(buyer, (last as { orderToken: string }).orderToken);
  const blocked = await buyer.request.post("/api/v1/orders", { data: leadBody(shop, phone) });
  expect(blocked.status()).toBe(429);
  expect((await blocked.json()).error.message).toContain("Bu raqamdan");
  expect(ordersOf(shop)).toHaveLength(1);
});

test("limitdan oshgan so'rov kutib turganda buyurtma yakunlansa yoki muddati tugasa, yangi lid ochilmaydi", async ({ browser }) => {
  for (const change of ["stage = 'placed'", "created_at = now() - interval '31 minutes'"]) {
    const shop = createShop();
    const buyer = await newBuyer(browser);
    const phone = newPhone();
    const send = (ip: string) =>
      buyer.request.post("/api/v1/orders", { data: leadBody(shop, phone), headers: { "x-forwarded-for": ip } });
    for (let i = 0; i < 3; i += 1) expect((await send(`10.78.0.${i + 1}`)).status()).toBe(201);
    const [order] = ordersOf(shop);

    // Dastlabki tekshiruv ochiq buyurtmani ko'radi, baza esa yakunlanganini: o'zgarish hali yozilmagan
    const other = await holdTransaction(`update orders set ${change} where id = '${order.id}'`);
    const results = await Promise.all([1, 2, 3, 4].map((i) => send(`10.78.1.${i}`)));
    await other.done;
    expect(results.map((r) => r.status()), change).toEqual([429, 429, 429, 429]);
    expect(ordersOf(shop)).toHaveLength(1);
    expect(sql(`select count(*)::int n from outbox where workspace_id = '${shop.id}' and topic = 'telegram.send'`)).toEqual([{ n: 1 }]);
  }
});

test("orqaga qaytish: boshqa raqam alohida buyurtma, avvalgi xaridor ma'lumoti chiqmaydi", async ({ browser }) => {
  const shop = createShop();
  const other = createShop();
  const buyer = await newBuyer(browser);
  const page = await buyer.newPage();
  const [first, second] = [newPhone(), newPhone()];
  await openShop(page, shop);
  await fillLead(page, "Birinchi Xaridor", first);
  await submitLead(page);
  await expect(page).toHaveURL(/\/checkout\?t=/);
  const firstUrl = page.url();

  await page.goBack();
  await expect(page.locator("#order-form button[type=submit]")).toBeEnabled();
  await fillLead(page, "Ikkinchi Xaridor", second);
  await submitLead(page);
  await expect(page).not.toHaveURL(firstUrl);
  await expect(page).toHaveURL(/\/checkout\?t=/);
  await expect(page.getByText("Ikkinchi Xaridor")).toBeVisible();
  await expect(page.getByText("Birinchi Xaridor")).toBeHidden();
  expect(ordersOf(shop).map((o) => o.customer_phone)).toEqual([first, second]);

  // Shu raqam boshqa mahsulotda: alohida lid, chek havolasi begona sahifada ochilmaydi
  await createLead(buyer, other, first);
  expect(ordersOf(other)).toHaveLength(1);
  const token = new URL(firstUrl).searchParams.get("t")!;
  await page.goto(`/shop/${other.slug}/checkout?t=${token}`);
  await expect(page.getByText("Birinchi Xaridor")).toHaveCount(0);
});

test("Pixel bloklangan: lid saqlanadi, checkout ochiladi", async ({ browser }) => {
  const shop = createShop();
  exec(`update workspaces set meta_pixel_id = '123456789012345' where id = '${shop.id}'`);
  const buyer = await newBuyer(browser);
  const page = await buyer.newPage();
  await page.route(/facebook\.(net|com)/, (route) => route.abort());
  await openShop(page, shop);
  await fillLead(page, "Aziza", newPhone());
  await submitLead(page);
  await expect(page).toHaveURL(/\/checkout\?t=/);
  expect(ordersOf(shop)).toHaveLength(1);
});
