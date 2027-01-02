import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { appEnv } from "./env";
import { advance, createLead, createShop, exec, externalCalls, holdTelegram, holdTransaction, login, makeOutboxDue, newBuyer, operatorAction, placeCod, resetExternal, runCron, sql, type Shop } from "./helpers";

const orderRow = (id: string) =>
  sql<{ fulfillment_status: string; cancel_reason: string | null; operator_note: string | null; callback_at: string | null }>(
    `select fulfillment_status, cancel_reason, operator_note, callback_at from orders where id = '${id}'`,
  )[0];

async function placedOrder(browser: Parameters<typeof newBuyer>[0], shop: Shop, name = "Sinov Xaridor") {
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop, undefined, { name });
  await placeCod(buyer, order.orderToken);
  return order;
}

async function operatorPage(browser: Parameters<typeof newBuyer>[0], email: string, path: string): Promise<Page> {
  const page = await (await login(browser, email)).newPage();
  await page.goto(path);
  return page;
}

const cancelAs = async (page: Page, reason: string) => {
  await page.getByRole("button", { name: "Bekor qilish", exact: true }).click();
  await page.getByRole("button", { name: reason, exact: true }).click();
};
const tashkentLocal = (ms: number) => new Date(ms + 5 * 3_600_000).toISOString().slice(0, 16);

test("Telegram'siz do'kon: lid topiladi, izoh, qayta aloqa, kechikkan, tasdiq, bekor sababi", async ({ browser }) => {
  const shop = createShop();
  const late = await placedOrder(browser, shop, "Kechikkan Mijoz");
  const future = await placedOrder(browser, shop, "Keyinroq Mijoz");
  const closed = await placedOrder(browser, shop, "Yakunlangan Mijoz");

  const page = await operatorPage(browser, shop.operators[0], "/kabinet/buyurtmalar?tab=new");
  await expect(page.getByText("Keyinroq Mijoz")).toBeVisible();
  await page.getByText("Keyinroq Mijoz").click();
  await expect(page.getByRole("heading", { name: "Keyinroq Mijoz" })).toBeVisible();
  await page.getByLabel("Izoh (mijoz ko'rmaydi)").fill("Kechqurun bo'sh");
  await page.getByLabel("Keyinroq qo'ng'iroq qilish").fill(tashkentLocal(Date.now() + 3 * 3_600_000));
  await page.getByRole("button", { name: "Izohni saqlash" }).click();
  await expect.poll(() => orderRow(future.orderId).operator_note).toBe("Kechqurun bo'sh");
  expect(Date.parse(orderRow(future.orderId).callback_at!)).toBeGreaterThan(Date.now());

  // Vaqti o'tgan va yakunlangan holatlar (vaqt bazada siljitiladi)
  exec(`update orders set callback_at = now() - interval '2 hours 17 seconds' where id in ('${late.orderId}', '${closed.orderId}')`);
  advance(shop, closed.orderId, "confirm");
  await page.goto("/kabinet/buyurtmalar?tab=callback");
  await expect(page.getByText("Kechikkan Mijoz")).toBeVisible();
  await expect(page.getByText("Keyinroq Mijoz")).toBeVisible();
  await expect(page.getByText("Yakunlangan Mijoz")).toHaveCount(0);
  await expect(page.getByText(/qo'ng'iroq kerak edi/)).toHaveCount(1);
  await page.goto("/kabinet/buyurtmalar?tab=callback&overdue=1");
  await expect(page.getByText("Kechikkan Mijoz")).toBeVisible();
  await expect(page.getByText("Keyinroq Mijoz")).toHaveCount(0);

  // Vaqti o'tgan buyurtmaga izoh qo'shish "kelajakni tanlang" deb to'silmaydi
  await page.getByText("Kechikkan Mijoz").click();
  await page.getByLabel("Izoh (mijoz ko'rmaydi)").fill("Ko'tarmadi");
  await page.getByRole("button", { name: "Izohni saqlash" }).click();
  await expect.poll(() => orderRow(late.orderId).operator_note).toBe("Ko'tarmadi");

  await cancelAs(page, "Qimmat");
  await expect.poll(() => orderRow(late.orderId)).toMatchObject({ fulfillment_status: "cancelled", cancel_reason: "expensive" });
  await page.goto(`/kabinet/buyurtmalar/${future.orderNumber}`);
  await operatorAction(page, "Tasdiqlash");
  await expect.poll(() => orderRow(future.orderId).fulfillment_status).toBe("confirmed");
});

test("ikki operator qarama-qarshi amal: eskirgan sahifa boshqasining ishini buzmaydi", async ({ browser }) => {
  const shop = createShop();
  const first = await placedOrder(browser, shop);
  const path = `/kabinet/buyurtmalar/${first.orderNumber}`;
  const a = await operatorPage(browser, shop.operators[0], path);
  const b = await operatorPage(browser, shop.operators[1], path);

  // A tasdiqladi, B eski sahifada "Bekor" bosdi
  await operatorAction(a, "Tasdiqlash");
  await expect.poll(() => orderRow(first.orderId).fulfillment_status).toBe("confirmed");
  await cancelAs(b, "Qimmat");
  await expect(b.getByText("Buni boshqa odam allaqachon o'zgartirgan")).toBeVisible();
  await expect(b.getByRole("button", { name: "Jo'natildi", exact: true })).toBeVisible();
  expect(orderRow(first.orderId)).toMatchObject({ fulfillment_status: "confirmed", cancel_reason: null });
  // Yangilangan sahifadan ongli bekor qilish mumkin
  await cancelAs(b, "Qimmat");
  await expect.poll(() => orderRow(first.orderId).fulfillment_status).toBe("cancelled");

  // Teskarisi: A bekor qildi, B eski sahifada tasdiqladi
  const second = await placedOrder(browser, shop);
  await a.goto(`/kabinet/buyurtmalar/${second.orderNumber}`);
  await b.goto(`/kabinet/buyurtmalar/${second.orderNumber}`);
  await cancelAs(a, "Fikridan qaytdi");
  await expect.poll(() => orderRow(second.orderId).fulfillment_status).toBe("cancelled");
  await operatorAction(b, "Tasdiqlash");
  await expect(b.getByText("Buyurtma bekor qilingan")).toBeVisible();
  expect(orderRow(second.orderId).fulfillment_status).toBe("cancelled");
});

test("bir lahzada bosilgan yetkazildi va qaytdi: faqat bittasi o'tadi", async ({ browser }) => {
  const shop = createShop();
  const order = await placedOrder(browser, shop);
  advance(shop, order.orderId, "confirm", "ship");
  const path = `/kabinet/buyurtmalar/${order.orderNumber}`;
  const a = await operatorPage(browser, shop.operators[0], path);
  const b = await operatorPage(browser, shop.operators[1], path);
  await a.getByRole("button", { name: "Yetkazildi", exact: true }).click();
  await b.getByRole("button", { name: "Qaytdi", exact: true }).click();
  await Promise.all([
    a.getByRole("button", { name: "Ha", exact: true }).click(),
    b.getByRole("button", { name: "Ha", exact: true }).click(),
  ]);
  await expect.poll(() => orderRow(order.orderId).fulfillment_status).toMatch(/^(delivered|returned)$/);
  const status = orderRow(order.orderId).fulfillment_status;
  for (const page of [a, b]) {
    await expect(page.getByRole("button", { name: "Yetkazildi", exact: true })).toHaveCount(0);
    await expect(page.getByText(status === "delivered" ? "Yetkazildi" : "Qaytdi").first()).toBeVisible();
  }
  expect(sql(`select count(*)::int n from order_events where order_id = '${order.orderId}' and to_value in ('delivered', 'returned')`)).toEqual([{ n: 1 }]);
  expect(sql(`select count(*)::int n from payments where order_id = '${order.orderId}'`)).toEqual([{ n: status === "delivered" ? 1 : 0 }]);
});

test("izoh: ikkinchi operator birinchisining yozuvini bilmasdan o'chirmaydi", async ({ browser }) => {
  const shop = createShop();
  const order = await placedOrder(browser, shop);
  const path = `/kabinet/buyurtmalar/${order.orderNumber}`;
  const a = await operatorPage(browser, shop.operators[0], path);
  const b = await operatorPage(browser, shop.operators[1], path);
  await a.getByLabel("Izoh (mijoz ko'rmaydi)").fill("Manzil: 5-uy");
  await a.getByRole("button", { name: "Izohni saqlash" }).click();
  await expect.poll(() => orderRow(order.orderId).operator_note).toBe("Manzil: 5-uy");

  await b.getByLabel("Izoh (mijoz ko'rmaydi)").fill("Ertaga olsin");
  await b.getByRole("button", { name: "Izohni saqlash" }).click();
  await expect(b.getByText("Boshqa xodim saqlagani: Manzil: 5-uy")).toBeVisible();
  await expect(b.getByLabel("Izoh (mijoz ko'rmaydi)")).toHaveValue("Ertaga olsin");
  expect(orderRow(order.orderId).operator_note).toBe("Manzil: 5-uy");
  await b.getByLabel("Izoh (mijoz ko'rmaydi)").fill("Manzil: 5-uy. Ertaga olsin");
  await b.getByRole("button", { name: "Izohni saqlash" }).click();
  await expect.poll(() => orderRow(order.orderId).operator_note).toBe("Manzil: 5-uy. Ertaga olsin");
});

test("bir lahzadagi tasdiq va bekor: bazada kutib turgan amal yangi holatni ko'radi", async ({ browser }) => {
  const shop = createShop();
  const order = await placedOrder(browser, shop);
  const b = await operatorPage(browser, shop.operators[1], `/kabinet/buyurtmalar/${order.orderNumber}`);
  await b.getByRole("button", { name: "Bekor qilish", exact: true }).click();
  // A ning tasdig'i hali yozilib turibdi: B ning so'rovi uni oldindan ko'ra olmaydi, qulfda kutadi
  const a = await holdTransaction(
    `select public.apply_operator_action('${shop.id}', '${order.orderId}', 'confirm', 'seller:${shop.operators[0]}', 1)`,
  );
  await b.getByRole("button", { name: "Qimmat", exact: true }).click();
  await a.done;
  await expect(b.getByText("Buni boshqa odam allaqachon o'zgartirgan")).toBeVisible();
  expect(orderRow(order.orderId)).toMatchObject({ fulfillment_status: "confirmed", cancel_reason: null });
});

test("bir lahzadagi izoh va vaqt: yo'qolmaydi, tegilmagan vaqt ustidan eskisi yozilmaydi", async ({ browser }) => {
  const shop = createShop();
  const order = await placedOrder(browser, shop);
  exec(`update orders set callback_at = date_trunc('minute', now()) + interval '1 hour' where id = '${order.orderId}'`);
  const b = await operatorPage(browser, shop.operators[1], `/kabinet/buyurtmalar/${order.orderNumber}`);
  const field = b.getByLabel("Keyinroq qo'ng'iroq qilish");
  const before = await field.inputValue();
  await b.getByLabel("Izoh (mijoz ko'rmaydi)").fill("Ertaga olsin");

  const a = await holdTransaction(
    `select public.set_order_followup('${shop.id}', '${order.orderId}', 'Manzil: 5-uy', date_trunc('minute', now()) + interval '3 hours', 'seller:${shop.operators[0]}')`,
  );
  await b.getByRole("button", { name: "Izohni saqlash" }).click();
  await a.done;
  await expect(b.getByText(/Boshqa xodim saqlagani: Manzil: 5-uy/)).toBeVisible();
  const saved = orderRow(order.orderId);
  expect(saved.operator_note).toBe("Manzil: 5-uy");

  // B vaqtga tegmagan: maydon A ning vaqtiga o'tadi, o'zi yozgan izoh qoladi
  await expect(field).not.toHaveValue(before);
  await expect(b.getByLabel("Izoh (mijoz ko'rmaydi)")).toHaveValue("Ertaga olsin");
  await b.getByRole("button", { name: "Izohni saqlash" }).click();
  await expect.poll(() => orderRow(order.orderId).operator_note).toBe("Ertaga olsin");
  expect(orderRow(order.orderId).callback_at).toBe(saved.callback_at);
});

/** Telegram guruhidagi haqiqiy karta: oxirgi yuborilgan yoki tahrirlangan xabar tugmalari. */
async function cardButtons(request: APIRequestContext, orderId: string): Promise<string[]> {
  const cards = (await externalCalls(request, "telegram"))
    .map((c) => (c.body.reply_markup as { inline_keyboard?: { callback_data: string }[][] } | undefined)?.inline_keyboard?.flat().map((b) => b.callback_data) ?? [])
    .filter((buttons) => buttons.some((data) => data.includes(orderId)));
  return cards.at(-1) ?? [];
}
function telegramTap(request: APIRequestContext, chatId: number) {
  let update = Date.now() * 10;
  return async (data: string) => {
    const res = await request.post("/api/webhooks/telegram", {
      headers: { "x-telegram-bot-api-secret-token": appEnv.TELEGRAM_WEBHOOK_SECRET },
      data: {
        update_id: (update += 1),
        callback_query: { id: "cq", from: { id: 7, first_name: "Vali" }, message: { message_id: 1, chat: { id: chatId } }, data },
      },
    });
    return ((await res.json()) as { text?: string }).text;
  };
}
const STALE = /Bu karta eskirgan edi/;

/** Guruhdagi karta shu versiyaga yetib kelguncha kutadi va `action` tugmasini beradi. */
async function cardButton(request: APIRequestContext, orderId: string, action: string, version: number, reason = ""): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(async () => {
      found = (await cardButtons(request, orderId)).find((d) => d.startsWith(`${action}:`) && d.endsWith(`${reason && `:${reason}`}:v${version}`));
      return found ?? "";
    }, { message: `${action} v${version} kartada chiqmadi`, timeout: 10_000 })
    .not.toBe("");
  return found!;
}

test("Telegram: karta yangilanishi yo'lda qolsa eski tugma rad etiladi, yetib kelgach yangisi ishlaydi", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ chatId: -6203 });
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  const tap = telegramTap(request, -6203);
  const old = await cardButton(request, order.orderId, "cancel", 0);

  const slow = await holdTelegram(request, `${order.orderId}:v1`);
  await placeCod(buyer, order.orderToken);
  await slow.waiting();
  // Cron hech narsa topmaydi: tahrir tezkor yuborish qulfida. Guruhda hali eski karta turibdi
  await runCron(request, "outbox");
  expect((await cardButtons(request, order.orderId)).find((d) => d.startsWith("cancel:"))).toBe(old);
  expect(await tap(old)).toMatch(STALE);
  expect(orderRow(order.orderId)).toMatchObject({ fulfillment_status: "new", cancel_reason: null });

  await slow.release();
  expect(await tap(await cardButton(request, order.orderId, "cancel", 1))).toBe("Sababni tanlang");
});

test("Telegram: kechikkan eski tahrir yangi karta ustiga yozilib qolmaydi", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ chatId: -6204 });
  const order = await placedOrder(browser, shop);
  const tap = telegramTap(request, -6204);
  const cancel = await cardButton(request, order.orderId, "cancel", 1);

  // "Sababni tanlang" tahriri (v1) yo'lda qoldi, shu orada kabinetda tasdiqlandi va v2 karta yetib bordi
  const slow = await holdTelegram(request, `cxr:${order.orderId}`);
  expect(await tap(cancel)).toBe("Sababni tanlang");
  await slow.waiting();
  advance(shop, order.orderId, "confirm");
  await runCron(request, "outbox");
  await cardButton(request, order.orderId, "ship", 2);

  // Eski tahrir endi yetib keldi
  const before = (await externalCalls(request, "telegram")).length;
  await slow.release();
  await expect.poll(async () => (await externalCalls(request, "telegram")).length).toBeGreaterThan(before);
  await expect.poll(() => sql(`select 1 from outbox where order_id = '${order.orderId}' and status = 'processing'`).length).toBe(0);
  expect(await cardButtons(request, order.orderId)).toContain(`ship:${order.orderId}:v2`);
  // Navbatda kutib qolgan tahrirlar ham kartani orqaga qaytarmaydi
  makeOutboxDue(shop);
  await runCron(request, "outbox");
  expect(await cardButtons(request, order.orderId)).toContain(`ship:${order.orderId}:v2`);
  expect(orderRow(order.orderId).fulfillment_status).toBe("confirmed");
});

test("Telegram: kabinetda tasdiqlangan buyurtma eski kartadagi bekor tugmasi bilan yopilmaydi", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ chatId: -6201 });
  const order = await placedOrder(browser, shop);
  const tap = telegramTap(request, -6201);
  // Rasmiylashtirish kartani v1 ga o'tkazadi: tahrir yetib kelguncha guruhda v0 turadi
  expect(await tap(await cardButton(request, order.orderId, "cancel", 1))).toBe("Sababni tanlang");
  const reason = await cardButton(request, order.orderId, "cxr", 1, "expensive");

  const a = await holdTransaction(
    `select public.apply_operator_action('${shop.id}', '${order.orderId}', 'confirm', 'seller:${shop.operators[0]}', 1)`,
  );
  expect(await tap(reason)).toMatch(STALE);
  await a.done;
  expect(orderRow(order.orderId)).toMatchObject({ fulfillment_status: "confirmed", cancel_reason: null });

  // Karta o'zi yangilandi, undan ongli bekor qilish ishlaydi
  await runCron(request, "outbox");
  await cardButton(request, order.orderId, "ship", 2);
  expect(await tap(await cardButton(request, order.orderId, "cancel", 2))).toBe("Sababni tanlang");
  expect(await tap(await cardButton(request, order.orderId, "cxr", 2, "expensive"))).toBe("❌ Buyurtma bekor qilindi");
  expect(orderRow(order.orderId).fulfillment_status).toBe("cancelled");
});

test("Telegram: xaridor qayta tiklagan buyurtma va yangilanishdan oldingi kartalar", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ chatId: -6202 });
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  const tap = telegramTap(request, -6202);
  expect(await tap(await cardButton(request, order.orderId, "cancel", 0))).toBe("Sababni tanlang");
  const oldReason = await cardButton(request, order.orderId, "cxr", 0, "no_answer");

  // new → cancelled → xaridor COD → new
  advance(shop, order.orderId, "cancel");
  await placeCod(buyer, order.orderToken);
  expect(orderRow(order.orderId).fulfillment_status).toBe("new");

  // Eski kartaning sababi ham, M62 dan oldingi (versiyasiz) tugmalar ham buyurtmaga tegmaydi
  const events = () => sql<{ n: number }>(`select count(*)::int n from order_events where order_id = '${order.orderId}'`)[0].n;
  const before = events();
  expect(await tap(oldReason)).toMatch(STALE);
  for (const legacy of [`cxr:${order.orderId}:no_answer`, `cancel:${order.orderId}`, `confirm:${order.orderId}`, `call:${order.orderId}`]) {
    expect(await tap(legacy), legacy).toMatch(STALE);
  }
  expect(orderRow(order.orderId)).toMatchObject({ fulfillment_status: "new", cancel_reason: null });
  expect(events()).toBe(before);

  // Bosish kartani yangiladi: yangi tugma ishlaydi
  await runCron(request, "outbox");
  expect(await tap(await cardButton(request, order.orderId, "confirm", 2))).toBe("✅ Buyurtma tasdiqlandi");
  expect(orderRow(order.orderId).fulfillment_status).toBe("confirmed");
});

test("bekor qilingan lidni xaridor qayta tikladi: eski sahifadagi bekor yangi buyurtmani yopmaydi", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  const b = await operatorPage(browser, shop.operators[1], `/kabinet/buyurtmalar/${order.orderNumber}`);
  await b.getByRole("button", { name: "Bekor qilish", exact: true }).click();

  // new → cancelled → xaridor o'zi COD qildi → yana new: holat B ko'rganiga teng, buyurtma esa boshqa
  advance(shop, order.orderId, "cancel");
  await placeCod(buyer, order.orderToken);
  expect(orderRow(order.orderId)).toMatchObject({ fulfillment_status: "new", cancel_reason: null });

  await b.getByRole("button", { name: "Qimmat", exact: true }).click();
  await expect(b.getByText("Buni boshqa odam allaqachon o'zgartirgan")).toBeVisible();
  expect(orderRow(order.orderId)).toMatchObject({ fulfillment_status: "new", cancel_reason: null });
  // Yangilangan sahifada ish davom etadi
  await operatorAction(b, "Tasdiqlash");
  await expect.poll(() => orderRow(order.orderId).fulfillment_status).toBe("confirmed");
});

test("egasi hisoboti va CSV voqealar bilan mos, operator hisobot va sirni ololmaydi", async ({ browser }) => {
  const shop = createShop();
  const other = createShop();
  const [x, y, foreign] = [await placedOrder(browser, shop), await placedOrder(browser, shop), await placedOrder(browser, other)];
  advance(other, foreign.orderId, "confirm");
  const a = await operatorPage(browser, shop.operators[0], `/kabinet/buyurtmalar/${x.orderNumber}`);
  for (let i = 0; i < 2; i += 1) {
    await a.getByRole("button", { name: "Qo'ng'iroq qildim" }).click();
    await expect.poll(() => sql<{ n: number }>(`select count(*)::int n from order_events where order_id = '${x.orderId}' and type = 'telegram_action'`)[0].n).toBeGreaterThan(i === 0 ? 0 : 1);
  }
  await a.reload();
  await operatorAction(a, "Tasdiqlash");
  await expect.poll(() => orderRow(x.orderId).fulfillment_status).toBe("confirmed");
  const b = await operatorPage(browser, shop.operators[1], `/kabinet/buyurtmalar/${y.orderNumber}`);
  await cancelAs(b, "Qimmat");
  await expect.poll(() => orderRow(y.orderId).fulfillment_status).toBe("cancelled");

  const owner = await operatorPage(browser, shop.owner, "/kabinet");
  const list = owner.getByTestId("activity");
  await expect(list).toContainText(shop.operators[0]);
  await expect(list).not.toContainText(other.operators[0]);
  const download = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "CSV yuklash" }).or(owner.getByRole("link", { name: "CSV yuklash" })).click();
  const csv = readFileSync(await (await download).path(), "utf8").replace("\uFEFF", "").split("\r\n");
  const events = sql<{ actor: string; action: string; n: number }>(`select substr(actor, 8) actor, data->>'action' action, count(distinct order_id)::int n
    from order_events where workspace_id = '${shop.id}' and actor like 'seller:%' and type in ('fulfillment', 'telegram_action') group by 1, 2`);
  const columns = ["call", "confirm", "cancel", "ship", "deliver", "return"];
  for (const operator of shop.operators) {
    const row = csv.find((line) => line.includes(operator))!.split(",").map((v) => v.replaceAll('"', ""));
    columns.forEach((action, i) => {
      expect(Number(row[i + 2]), `${operator} ${action}`).toBe(events.find((e) => e.actor === operator && e.action === action)?.n ?? 0);
    });
  }
  expect(csv.find((line) => line.includes(shop.operators[0]))).toContain(",1,1,1,0,0,0,0");

  await a.goto("/kabinet");
  await expect(a).toHaveURL(/\/kabinet\/buyurtmalar$/);
  await expect(a.getByTestId("activity")).toHaveCount(0);
  await a.goto(`/kabinet/buyurtmalar/${foreign.orderNumber}`);
  await expect(a.getByText("Sinov Xaridor")).toHaveCount(0);
});
