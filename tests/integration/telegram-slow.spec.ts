import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  advance, breakExternal, createLead, createShop, deleteCard, exec, externalCalls, holdTelegram, makeOutboxDue, newBuyer, resetExternal, runCron, sql,
} from "./helpers";

// Sekin yoki xato beruvchi Telegram: ishchi vaqtida tugaydi, karta takrorlanmaydi, xabar yo'qolmaydi (M69 audit).

const rows = (shopId: string, where: string) =>
  sql<{ n: number }>(`select count(*)::int n from outbox where workspace_id = '${shopId}' and topic like 'telegram.%' and (${where})`)[0].n;
const cardId = (orderId: string) =>
  sql<{ id: number | null }>(`select telegram_message_id id from orders where id = '${orderId}'`)[0].id;

/** Shu buyurtmaning guruhga borgan kartalari: yangi xabarlar va tahrirlar alohida. */
async function cards(request: APIRequestContext, orderId: string) {
  const mine = (await externalCalls(request, "telegram")).filter((c) => JSON.stringify(c.body.reply_markup ?? "").includes(orderId));
  return { sent: mine.filter((c) => c.path === "/sendMessage"), last: mine.at(-1) };
}

test("o'chirilgan karta: ikki ishchi parallel tahrirlaydi, guruhda bitta yangi karta paydo bo'ladi", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ chatId: -6901 });
  const { orderId } = await createLead(await newBuyer(browser), shop);
  await expect.poll(() => cardId(orderId)).not.toBeNull();
  const deleted = cardId(orderId)!;
  await deleteCard(request, deleted);

  // 1-ishchi yangi kartani yubordi, javob hali kelmadi
  const slow = await holdTelegram(request, orderId);
  advance(shop, orderId, "confirm");
  const first = runCron(request, "outbox");
  await slow.waiting();
  // 2-ishchi ham o'sha kartani o'chirilgan deb ko'radi
  advance(shop, orderId, "ship");
  const second = await Promise.race([runCron(request, "outbox").then(() => "tugadi"), new Promise((r) => setTimeout(r, 8_000, "kutib qoldi"))]);
  await slow.release();
  await first;
  expect(second).toBe("tugadi");

  makeOutboxDue(shop);
  await runCron(request, "outbox");
  const { sent, last } = await cards(request, orderId);
  expect(sent).toHaveLength(2); // birinchi karta va uning o'rniga bitta yangisi
  expect(cardId(orderId)).toBeGreaterThan(deleted);
  expect(JSON.stringify(last!.body)).toContain(`deliver:${orderId}:v2`);
  expect(rows(shop.id, "status <> 'done'")).toBe(0);
  expect(sql(`select 1 from rate_limits where key = 'lock:tg-card:${orderId}'`)).toHaveLength(0);
});

test("429: urinish sanalmaydi, keyin o'sha karta joriy holatga keladi", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ chatId: -6902 });
  const { orderId } = await createLead(await newBuyer(browser), shop);
  await expect.poll(() => cardId(orderId)).not.toBeNull();
  const before = cardId(orderId);

  await breakExternal(request, { telegram: 429 });
  advance(shop, orderId, "confirm");
  await runCron(request, "outbox");
  expect(rows(shop.id, "status = 'pending' and attempts = 0")).toBeGreaterThan(0);
  expect(rows(shop.id, "status in ('dead', 'processing') or attempts > 0")).toBe(0);

  await breakExternal(request, {});
  makeOutboxDue(shop);
  await runCron(request, "outbox");
  const { sent, last } = await cards(request, orderId);
  expect(sent).toHaveLength(1);
  expect(JSON.stringify(last!.body)).toContain(`ship:${orderId}:v1`);
  expect(cardId(orderId)).toBe(before);
  expect(rows(shop.id, "status <> 'done'")).toBe(0);
});

test("Telegram butunlay osilib qolsa: cron 60 soniyaga yetmay tugaydi, kartalar keyin takrorsiz yangilanadi", async ({ browser, request }) => {
  test.setTimeout(150_000);
  await resetExternal(request);
  const shop = createShop({ chatId: -6903 });
  const orders: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const { orderId } = await createLead(await newBuyer(browser), shop);
    await expect.poll(() => cardId(orderId)).not.toBeNull();
    orders.push(orderId);
  }
  const slow = await holdTelegram(request, "-6903");
  // Boshqa testlardan qolgan qatorlar vaqtni yemasin
  exec(`update outbox set next_attempt_at = now() + interval '1 hour' where status = 'pending' and workspace_id <> '${shop.id}'`);
  for (const id of orders) advance(shop, id, "confirm");

  const startedAt = Date.now();
  await runCron(request, "outbox");
  const seconds = (Date.now() - startedAt) / 1000;
  expect(seconds).toBeGreaterThan(40); // haqiqatan osilgan edi
  expect(seconds).toBeLessThan(58);
  // Hammasi navbatda: qulfda qolgan ham, o'lgan ham yo'q
  expect(rows(shop.id, "status = 'pending'")).toBe(6);
  expect(rows(shop.id, "status in ('processing', 'dead')")).toBe(0);

  await slow.release();
  makeOutboxDue(shop);
  await runCron(request, "outbox");
  for (const id of orders) {
    const { sent, last } = await cards(request, id);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(last!.body)).toContain(`ship:${id}:v1`);
  }
  expect(rows(shop.id, "status <> 'done'")).toBe(0);
});
