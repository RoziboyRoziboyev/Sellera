import { expect, test, type Page } from "@playwright/test";
import {
  connectMeta, createShop, exec, externalCalls, login, makeOutboxDue, newBuyer, newPhone, operatorAction, resetExternal, runCron, sql,
} from "./helpers";

// Bitta xaridorning uzluksiz yo'li (M82): har bo'lak alohida testda bor, bu yerda ular bir buyurtmada ketma-ket uchrashadi.

const DELIVERY = 25_000;
const soum = (value: number) => `${value.toLocaleString("ru-RU").replace(/\s/g, " ")} so'm`;
/** Ko'rinib turgan sahifa matni: Next oldingi sahifani yashirin holda saqlaydi. */
const text = async (page: Page) => (await page.locator("main:visible").allInnerTexts()).join(" ").replace(/\s+/g, " ");

test("telefon avtomatik to'ldirilishi: klaviatura qanday yozsa ham bazaga bitta to'g'ri raqam tushadi", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const phone = newPhone();
  const local = phone.slice(3);
  // [avval qo'lda yozilgani, klaviatura qo'ygani]
  const cases: [string, string][] = [
    ["", `+${phone}`], ["", phone], ["", local], ["", `8${local}`], ["", `00${phone}`],
    ["", `+998 (${local.slice(0, 2)}) ${local.slice(2, 5)}-${local.slice(5, 7)}-${local.slice(7)}`],
    [local.slice(0, 2), local], [local.slice(0, 2), `+${phone}`], [local.slice(0, 5), local],
  ];
  const page = await buyer.newPage();
  for (const [typed, autofill] of cases) {
    await page.goto(`/shop/${shop.slug}`);
    await expect(page.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
    const input = page.locator("#customer-phone");
    await input.click();
    if (typed) await input.pressSequentially(typed);
    // Klaviatura taklifi yozilgan matn oxiriga bir bo'lib qo'shiladi
    await page.keyboard.insertText(autofill);
    const label = `"${typed}" + "${autofill}"`;
    expect((await input.inputValue()).replace(/\D/g, ""), label).toBe(phone);
  }
  await page.locator("#customer-name").fill("Aziza");
  await page.locator("#order-form button[type=submit]").click();
  await expect(page).toHaveURL(/\/checkout\?t=/);
  expect(sql(`select customer_phone from orders where workspace_id = '${shop.id}'`)).toEqual([{ customer_phone: phone }]);
});

test("orqaga, boshqa paket, qolib ketish, bekor, qayta rasmiylashtirish, yetkazish: bitta to'lov va bitta Purchase", async ({ browser, request }) => {
  test.setTimeout(120_000);
  await resetExternal(request);
  const shop = createShop({ deliverySoum: DELIVERY, chatId: -8201 });
  connectMeta(shop);
  const [one, two] = shop.offers.map((o) => o.soum + DELIVERY);
  const phone = newPhone();
  const buyer = await newBuyer(browser, { hasTouch: true, isMobile: true });
  const page = await buyer.newPage();
  await page.route(/facebook\.(net|com)/, (route) => route.abort());
  const orders = () => sql<{ id: string; number: number; stage: string; fulfillment_status: string; quantity: number; total_tiyin: number; cod_tiyin: number; paid_tiyin: number }>(
    `select id, number, stage, fulfillment_status, quantity, total_tiyin, cod_tiyin, paid_tiyin from orders where workspace_id = '${shop.id}'`);

  // 1. Bitta dona, keyin orqaga va ikki donalik paket: o'sha lid, yangi summa
  await page.goto(`/shop/${shop.slug}?utm_source=ig&utm_campaign=Yol`);
  await expect(page.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
  await page.locator("#customer-name").fill("Aziza");
  await page.locator("#customer-phone").fill(`+${phone}`);
  await page.locator("#order-form button[type=submit]").click();
  await expect(page).toHaveURL(/\/checkout\?t=/);
  await expect.poll(() => text(page)).toContain(soum(one));
  await page.goBack();
  await expect(page.locator("#order-form button[type=submit]")).toBeEnabled();
  await page.getByTestId("offer-card-1").click();
  await page.locator("#customer-name").fill("Aziza");
  await page.locator("#customer-phone").fill(`+${phone}`);
  await page.locator("#order-form button[type=submit]").dblclick();
  await expect(page).toHaveURL(/\/checkout\?t=/);
  await expect.poll(() => text(page)).toContain(soum(two));
  expect(orders()).toMatchObject([{ quantity: 2, total_tiyin: two * 100, cod_tiyin: two * 100 }]);
  await expect.poll(() => orders()[0].stage).toBe("checkout_opened");
  const order = orders()[0];

  // 2. Xaridor checkout'da qolib ketdi: 3 daqiqadan keyin operatorga uzatildi
  exec(`update orders set created_at = now() - interval '181 seconds' where id = '${order.id}'`);
  await runCron(request, "abandon");
  expect(orders()[0].stage).toBe("abandoned");

  // 3. Operator bekor qildi; ikkinchi operatorda eski sahifa ochiq qoldi
  const open = async (email: string) => {
    const operator = await (await login(browser, email)).newPage();
    await operator.goto(`/kabinet/buyurtmalar/${order.number}`);
    return operator;
  };
  const stale = await open(shop.operators[1]);
  await stale.getByRole("button", { name: "Bekor qilish", exact: true }).click();
  const first = await open(shop.operators[0]);
  await first.getByRole("button", { name: "Bekor qilish", exact: true }).click();
  await first.getByRole("button", { name: "Javob bermadi", exact: true }).click();
  await expect.poll(() => orders()[0].fulfillment_status).toBe("cancelled");

  // 4. Xaridor ochiq turgan sahifada o'zi tasdiqladi (ikki marta bosdi): o'sha buyurtma qayta tirildi
  await page.getByTestId("region-select").click();
  await page.getByRole("option", { name: "Toshkent shahri" }).click();
  await page.getByTestId("district-select").click();
  await page.getByRole("option").first().click();
  await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).dblclick();
  await expect(page).toHaveURL(/\/result\?t=/);
  expect(orders()).toMatchObject([{ stage: "placed", fulfillment_status: "new", quantity: 2, total_tiyin: two * 100, cod_tiyin: two * 100 }]);

  // Eski sahifadagi bekor yangi buyurtmani yopmaydi
  await stale.getByRole("button", { name: "Javob bermadi", exact: true }).click();
  await expect(stale.getByText("Buni boshqa odam allaqachon o'zgartirgan")).toBeVisible();
  expect(orders()[0].fulfillment_status).toBe("new");

  // 5. Operator yetkazib berdi
  await first.reload();
  for (const [button, status] of [["Tasdiqlash", "confirmed"], ["Jo'natildi", "shipped"], ["Yetkazildi", "delivered"]]) {
    await operatorAction(first, button);
    await expect.poll(() => orders()[0].fulfillment_status).toBe(status);
  }
  expect(orders()).toMatchObject([{ total_tiyin: two * 100, paid_tiyin: two * 100, cod_tiyin: 0 }]);
  expect(sql(`select provider, state, amount_tiyin from payments where workspace_id = '${shop.id}'`)).toEqual([{ provider: "cash", state: "paid", amount_tiyin: two * 100 }]);

  // 6. Natija sahifasi qayta ochilsa ham, cron qayta yursa ham bitta Purchase; summa bir xil
  for (let i = 0; i < 2; i += 1) {
    await page.reload();
    makeOutboxDue(shop);
    await runCron(request, "outbox");
  }
  const events = (await externalCalls(request, "meta")).flatMap((c) => c.body.data as { event_name: string; custom_data: { value: number } }[]);
  const purchases = events.filter((e) => e.event_name === "Purchase");
  expect(purchases).toHaveLength(1);
  expect(purchases[0].custom_data.value).toBe(two);
  expect(events.filter((e) => e.event_name === "Lead")).toHaveLength(1);

  // 7. Guruhda bitta karta, oxirgi ko'rinishi yetkazilgan; kabinetda o'sha summa
  // Operatorga javob xabarlari (qolib ketdi, qayta tirildi) karta emas
  const cards = (await externalCalls(request, "telegram")).filter((c) => c.body.chat_id === -8201 && !c.body.reply_parameters && String(c.body.text).includes(`#${order.number}`));
  expect(cards.filter((c) => c.path === "/sendMessage")).toHaveLength(1);
  expect(String(cards.at(-1)!.body.text).replace(/\s/g, " ")).toContain(soum(two).replace(" so'm", ""));
  await expect.poll(() => text(first)).toContain(soum(two));
  expect(sql(`select count(*)::int n from orders where workspace_id = '${shop.id}'`)).toEqual([{ n: 1 }]);
});
