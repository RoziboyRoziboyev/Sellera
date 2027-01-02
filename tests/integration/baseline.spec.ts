import { expect, test } from "@playwright/test";
import {
  createAdmin, createLead, createShop, externalCalls, login, newBuyer, newPhone, operatorAction, placeCod, resetExternal, sql,
} from "./helpers";

test("health: baza va kod sxemasi mos", async ({ request }) => {
  const body = await (await request.get("/api/health")).json();
  expect(body).toMatchObject({ ok: true, db: "ok", schema: { ok: true } });
  expect(body.schema.db).toBe(body.schema.expected);
});

test("xaridor → egasi → operator → yetkazildi: bitta buyurtma, pul va holat bazada", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ deliverySoum: 25_000, chatId: -1001 });
  const phone = newPhone();

  const buyer = await newBuyer(browser);
  const page = await buyer.newPage();
  await page.goto(`/shop/${shop.slug}?utm_source=ig&utm_campaign=Sinov&utm_id=777`);
  await expect(page.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
  await page.locator("#customer-name").fill("Aziza");
  await page.locator("#customer-phone").fill(`+${phone}`);
  await page.locator("#order-form button[type=submit]").click();
  await expect(page).toHaveURL(/\/checkout\?t=/, { timeout: 20_000 });
  await page.getByTestId("region-select").click();
  await page.getByRole("option", { name: "Toshkent shahri" }).click();
  await page.getByTestId("district-select").click();
  await page.getByRole("option").first().click();
  await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();
  await expect(page).toHaveURL(/\/result\?t=/);

  const rows = sql<{ id: string; number: number; stage: string; total_tiyin: number; cod_tiyin: number; utm_campaign: string }>(
    `select id, number, stage, total_tiyin, cod_tiyin, utm_campaign from orders where workspace_id = '${shop.id}'`,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ stage: "placed", total_tiyin: 17_500_000, cod_tiyin: 17_500_000, utm_campaign: "Sinov" });
  await expect.poll(async () => (await externalCalls(request, "telegram")).filter((c) => c.path === "/sendMessage").length).toBe(1);

  const owner = await login(browser, shop.owner);
  const ownerPage = await owner.newPage();
  await ownerPage.goto("/kabinet/buyurtmalar");
  await expect(ownerPage.getByText("Aziza").first()).toBeVisible();

  const operator = await login(browser, shop.operators[0]);
  const opPage = await operator.newPage();
  await opPage.goto(`/kabinet/buyurtmalar/${rows[0].number}`);
  for (const [button, status] of [["Tasdiqlash", "confirmed"], ["Jo'natildi", "shipped"], ["Yetkazildi", "delivered"]]) {
    await operatorAction(opPage, button);
    await expect
      .poll(() => sql<{ s: string }>(`select fulfillment_status s from orders where id = '${rows[0].id}'`)[0].s)
      .toBe(status);
    await opPage.reload();
  }
  expect(sql(`select payment_status, paid_tiyin, cod_tiyin from orders where id = '${rows[0].id}'`)).toEqual([
    { payment_status: "paid", paid_tiyin: 17_500_000, cod_tiyin: 0 },
  ]);
});

test("ikki do'kon va rollar: begona buyurtma, sahifa va hisobot ochilmaydi", async ({ browser }) => {
  const shopA = createShop();
  const shopB = createShop();
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shopA, undefined, { name: "Faqat A Xaridori" });
  await placeCod(buyer, order.orderToken);

  const ownerB = await login(browser, shopB.owner);
  const page = await ownerB.newPage();
  await page.goto("/kabinet/buyurtmalar");
  await expect(page.getByText("Faqat A Xaridori")).toHaveCount(0);
  for (const path of [`/kabinet/buyurtmalar/${order.orderNumber}`, `/kabinet/voronkalar/${shopA.slug}`, `/kabinet/voronkalar/${shopA.slug}/korish`]) {
    await page.goto(path);
    await expect(page.getByText("Faqat A Xaridori")).toHaveCount(0);
    await expect(page.getByText(`Mahsulot ${shopA.slug}`)).toHaveCount(0);
  }

  const operatorA = await login(browser, shopA.operators[0]);
  const opPage = await operatorA.newPage();
  await opPage.goto(`/kabinet/buyurtmalar/${order.orderNumber}`);
  await expect(opPage.getByText("Faqat A Xaridori").first()).toBeVisible();
  for (const path of ["/kabinet", "/kabinet/reklama", "/kabinet/ulanishlar", "/kabinet/voronkalar", "/kabinet/sozlamalar"]) {
    await opPage.goto(path);
    await expect(opPage).toHaveURL(/\/kabinet\/buyurtmalar$/);
  }
  await opPage.goto("/admin");
  await expect(opPage.getByText("403")).toBeVisible();

  const admin = await login(browser, createAdmin(), "admin");
  const adminPage = await admin.newPage();
  await adminPage.goto(`/admin/orders/${order.orderNumber}`);
  await expect(adminPage.getByText("Faqat A Xaridori").first()).toBeVisible();
  for (const path of ["/admin", "/admin/health", "/admin/pilot?seller=" + shopA.slug, `/admin/sellers/${shopA.slug}`, "/admin/reklama?seller=" + shopA.slug]) {
    const res = await adminPage.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(adminPage.getByText("Xatolik yuz berdi")).toHaveCount(0);
  }
});
