import { expect, test } from "@playwright/test";
import { advance, createAdmin, createLead, createShop, exec, login, newBuyer, operatorAction, placeCod, sql } from "./helpers";

const money = (id: string) =>
  sql(`select payment_status, paid_tiyin, manual_refund_tiyin, (select count(*)::int from payments p where p.order_id = o.id and p.provider = 'cash') cash
    from orders o where id = '${id}'`)[0];

/** Onlayn to'lov ulanmagan: 40 000 so'm predoplata yozuvi bazaga to'g'ridan-to'g'ri qo'yiladi. */
function prepay40k(shopId: string, orderId: string) {
  exec(`insert into payments(workspace_id, order_id, provider, kind, amount_tiyin, state, provider_txn_id, paid_at)
      values ('${shopId}', '${orderId}', 'atmos', 'prepay', 4000000, 'paid', 'it-${orderId}', now());
    update orders set payment_status = 'partially_paid', paid_tiyin = 4000000, prepay_tiyin = 4000000, payment_method = 'atmos_prepay' where id = '${orderId}'`);
}

test("COD 150 000 va qoldiq 110 000: kabinet, admin va baza bir xil, yetkazish takrorlanmaydi", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const cod = await createLead(buyer, shop);
  await placeCod(buyer, cod.orderToken);
  const partial = await createLead(buyer, shop);
  await placeCod(buyer, partial.orderToken);
  prepay40k(shop.id, partial.orderId);
  advance(shop, cod.orderId, "confirm", "ship");
  advance(shop, partial.orderId, "confirm", "ship");

  const admin = await (await login(browser, createAdmin(), "admin")).newPage();
  const codRow = admin.getByText("Yetkazganda olinadi (COD)").locator("..");
  await admin.goto(`/admin/orders/${cod.orderNumber}`);
  await expect(codRow).toContainText("150 000 so'm");
  await admin.goto(`/admin/orders/${partial.orderNumber}`);
  await expect(codRow).toContainText("110 000 so'm");

  const [one, two] = [
    await (await login(browser, shop.operators[0])).newPage(),
    await (await login(browser, shop.operators[1])).newPage(),
  ];
  for (const page of [one, two]) {
    await page.goto(`/kabinet/buyurtmalar/${partial.orderNumber}`);
    await page.getByRole("button", { name: "Yetkazildi", exact: true }).click();
    await expect(page.getByText(`#${partial.orderNumber} buyurtma uchun 110 000 so'm olindimi?`)).toBeVisible();
  }
  await Promise.all([one, two].map((page) => page.getByRole("button", { name: "Ha", exact: true }).click()));
  await expect.poll(() => money(partial.orderId)).toMatchObject({ payment_status: "paid", paid_tiyin: 15_000_000, cash: 1 });
  await one.goto(`/kabinet/buyurtmalar/${cod.orderNumber}`);
  await operatorAction(one, "Yetkazildi");
  await expect.poll(() => money(cod.orderId)).toMatchObject({ payment_status: "paid", paid_tiyin: 15_000_000, cash: 1 });
  expect(sql(`select amount_tiyin from payments where workspace_id = '${shop.id}' and provider = 'cash' order by 1`)).toEqual([
    { amount_tiyin: 11_000_000 }, { amount_tiyin: 15_000_000 },
  ]);
  expect(sql(`select count(*)::int n from outbox where workspace_id = '${shop.id}' and dedupe_key like 'capi:Purchase:%'`)).toEqual([{ n: 2 }]);
  await admin.goto(`/admin/orders/${partial.orderNumber}`);
  await expect(codRow).toContainText("0 so'm");
});

test("qaytgan buyurtma: 40 000 dan 15 000 qaytarildi, parallel qayd summadan oshmaydi", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  await placeCod(buyer, order.orderToken);
  prepay40k(shop.id, order.orderId);
  advance(shop, order.orderId, "confirm", "ship", "return");

  const ownerContext = await login(browser, shop.owner);
  const pages = [await ownerContext.newPage(), await ownerContext.newPage()];
  const fill = async (page: (typeof pages)[number], amount: string) => {
    await page.goto(`/kabinet/buyurtmalar/${order.orderNumber}`);
    await page.locator("summary", { hasText: /qaytar/i }).click();
    await page.locator("details input[inputmode=numeric]").fill(amount);
    await page.locator("details input[type=checkbox]").check();
  };
  const submit = (page: (typeof pages)[number]) => page.locator("details button", { hasText: /saqla|qayd/i }).click();

  // Ikki oynada bir vaqtda: faqat bittasi yoziladi
  await fill(pages[0], "15000");
  await fill(pages[1], "15000");
  await Promise.all(pages.map(submit));
  await expect.poll(() => money(order.orderId)).toMatchObject({ manual_refund_tiyin: 1_500_000, paid_tiyin: 4_000_000, cash: 0 });
  expect(sql(`select count(*)::int n from order_events where order_id = '${order.orderId}' and type = 'manual_refund'`)).toEqual([{ n: 1 }]);
  await pages[0].reload();
  await expect(pages[0].getByText(/25 000 so'm/).first()).toBeVisible();

  // To'langandan ko'p summa qabul qilinmaydi
  await pages[0].locator("summary", { hasText: /qaytar/i }).click();
  await pages[0].locator("details input[inputmode=numeric]").fill("40001");
  await expect(pages[0].locator("details button", { hasText: /saqla|qayd/i })).toBeDisabled();

  const admin = await (await login(browser, createAdmin(), "admin")).newPage();
  await admin.goto(`/admin/orders/${order.orderNumber}`);
  await expect(admin.getByText("Yetkazganda olinadi (COD)").locator("..")).toContainText(/\)\s*0 so'm/);
  await expect(admin.getByText("Qaytarish kerak").locator("..")).toContainText("25 000 so'm");
  await expect(admin.getByText("0 so'm → 15 000 so'm")).toBeVisible();

  // Operator qaytarishni qayd qila olmaydi
  const operator = await (await login(browser, shop.operators[0])).newPage();
  await operator.goto(`/kabinet/buyurtmalar/${order.orderNumber}`);
  await expect(operator.locator("summary", { hasText: /qaytar/i })).toHaveCount(0);
});
