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

/** Shu testdan oldin qolgan qatorlar vaqtni yemasin. */
const parkOthers = (shopId: string) =>
  exec(`update outbox set next_attempt_at = now() + interval '1 hour' where status = 'pending' and workspace_id <> '${shopId}'`);
/** Qulf muddati o'tdi: haqiqatda 60 soniyadan keyin bo'ladi. */
const expireLocks = (shopId: string) =>
  exec(`update outbox set locked_until = now() - interval '1 second' where status = 'processing' and workspace_id = '${shopId}';
    update outbox set next_attempt_at = now() where status = 'pending' and workspace_id = '${shopId}'`);

test("Telegram osilgan, baza sekin, 20 ta karta: cron 55 soniyada tugaydi, hech biri yo'qolmaydi va takrorlanmaydi", async ({ browser, request }) => {
  test.setTimeout(240_000);
  await resetExternal(request);
  const shop = createShop({ chatId: -6903 });
  const orders: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    const { orderId } = await createLead(await newBuyer(browser), shop);
    await expect.poll(() => cardId(orderId)).not.toBeNull();
    orders.push(orderId);
  }
  const slow = await holdTelegram(request, "-6903");
  parkOthers(shop.id);
  for (const id of orders) advance(shop, id, "confirm");
  // Navbatga har bir qaytarish va yakunlash 400 ms oladi
  exec(`create function it_slow_outbox() returns trigger language plpgsql as $$ begin perform pg_sleep(0.4); return new; end $$;
    create trigger it_slow_outbox before update on outbox for each row
      when (old.status = 'processing' and new.status <> 'processing') execute function it_slow_outbox()`);

  let seconds = 0;
  try {
    const startedAt = Date.now();
    await runCron(request, "outbox");
    seconds = (Date.now() - startedAt) / 1000;
  } finally {
    exec("drop trigger it_slow_outbox on outbox; drop function it_slow_outbox()");
  }
  console.log(`cron: ${seconds.toFixed(1)} s`);
  expect(seconds).toBeGreaterThan(25); // haqiqatan osilgan edi: ikki karta 15 soniyadan kutdi
  expect(seconds).toBeLessThan(55);
  expect(rows(shop.id, "status in ('pending', 'processing')")).toBe(20);
  // Urinish faqat Telegram'ga haqiqatan ketib, to'liq kutilgan so'rovlarga sanalgan
  const attempted = rows(shop.id, "attempts > 0");
  expect(attempted).toBeGreaterThan(0);
  expect(attempted).toBeLessThanOrEqual(2);
  expect(rows(shop.id, "attempts > 1")).toBe(0);

  await slow.release();
  expireLocks(shop.id);
  await runCron(request, "outbox");
  for (const id of orders) {
    const { sent, last } = await cards(request, id);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(last!.body)).toContain(`ship:${id}:v1`);
  }
  expect(rows(shop.id, "status <> 'done'")).toBe(0);
  expect(rows(shop.id, "attempts > 0")).toBe(attempted);
});

test("25 soatlik xabar, attempts=7, 15 soniyadan kam vaqt qolgan: o'lmaydi, urinish oshmaydi, keyin bir marta ketadi", async ({ browser, request }) => {
  test.setTimeout(150_000);
  await resetExternal(request);
  const shop = createShop({ chatId: -6904 });
  const orders: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { orderId } = await createLead(await newBuyer(browser), shop);
    await expect.poll(() => cardId(orderId)).not.toBeNull();
    orders.push(orderId);
  }
  const old = orders.pop()!;
  parkOthers(shop.id);
  const slow = await holdTelegram(request, "-6904", 13_500);
  for (const id of orders) advance(shop, id, "confirm");
  // CRM navbati bo'sh bo'lsin: aks holda Telegram 35-soniyada unga yo'l beradi va eski xabargacha yetilmaydi
  exec(`delete from outbox where workspace_id = '${shop.id}' and topic like 'crm.%'`);
  // Eski xabar navbatda oxirgi: guruhga hali chiqmagan, 7 marta urinilgan
  exec(`update orders set telegram_message_id = null where id = '${old}';
    delete from outbox where order_id = '${old}' and topic like 'telegram.%';
    insert into outbox(workspace_id, topic, order_id, payload, dedupe_key, attempts, created_at)
      values ('${shop.id}', 'telegram.send', '${old}', '{"order_id":"${old}"}', 'it-old:${old}', 7, now() - interval '25 hours')`);
  const sentBefore = (await cards(request, old)).sent.length;
  const state = () => sql(`select status, attempts from outbox where order_id = '${old}' and topic = 'telegram.send'`);

  // Uch tahrir 13,5 soniyadan kechikib javob oladi: eski xabarga ~9 soniya qoladi
  const startedAt = Date.now();
  await runCron(request, "outbox");
  expect(Date.now() - startedAt).toBeGreaterThan(40_000);
  await slow.release();
  expect((await cards(request, old)).sent).toHaveLength(sentBefore);
  expect(state()).toEqual([{ status: "processing", attempts: 7 }]);

  expireLocks(shop.id);
  await runCron(request, "outbox");
  expect((await cards(request, old)).sent).toHaveLength(sentBefore + 1);
  expect(state()).toEqual([{ status: "done", attempts: 7 }]);
});

test("Telegram osilgan: o'sha cron'da CRM hodisasi baribir ketadi", async ({ browser, request }) => {
  test.setTimeout(120_000);
  await resetExternal(request);
  const shop = createShop({ chatId: -6905 });
  const orders: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const { orderId } = await createLead(await newBuyer(browser), shop);
    await expect.poll(() => cardId(orderId)).not.toBeNull();
    orders.push(orderId);
  }
  parkOthers(shop.id);
  exec(`insert into integrations(workspace_id, provider, status, config, secret_id) values ('${shop.id}', 'crm_webhook', 'connected',
    '{"url":"https://crm.integration.example.com/hook"}', app_create_secret('{"webhook_secret":"s"}', 'crm-${shop.slug}'))`);
  // Lid paytidagi CRM qatorlari hisobga kirmasin: faqat 6 ta tasdiq hodisasi
  exec(`delete from outbox where workspace_id = '${shop.id}' and topic like 'crm.%'`);
  const slow = await holdTelegram(request, "-6905");
  for (const id of orders) advance(shop, id, "confirm");
  await runCron(request, "outbox");
  expect((await externalCalls(request, "crm")).length).toBe(6);
  await slow.release();
  expireLocks(shop.id);
  await runCron(request, "outbox");
  expect(rows(shop.id, "status <> 'done'")).toBe(0);
  for (const id of orders) expect((await cards(request, id)).sent).toHaveLength(1);
});

test("1 200 ta karta navbatda, Telegram osilgan: qolgani qulflanmaydi, pochta, GAPI va CRM o'sha cron'da ishlaydi", async ({ browser, request }) => {
  test.setTimeout(120_000);
  await resetExternal(request);
  const shop = createShop({ chatId: -6906 });
  const { orderId } = await createLead(await newBuyer(browser), shop);
  await expect.poll(() => cardId(orderId)).not.toBeNull();
  parkOthers(shop.id);
  // Xizmatlar ulanmagan: ularning qatori so'rovsiz "done" bo'ladi, bu yerda navbat yetganini bilish kifoya
  exec(`delete from outbox where workspace_id = '${shop.id}';
    insert into outbox(workspace_id, topic, order_id, payload, dedupe_key)
      select '${shop.id}', 'telegram.edit', '${orderId}', '{"order_id":"${orderId}"}', 'it-many:${orderId}:' || n from generate_series(1, 1200) n;
    insert into outbox(workspace_id, topic, order_id, payload, dedupe_key)
      select '${shop.id}', t, '${orderId}', '{"order_id":"${orderId}"}', 'it-svc:${orderId}:' || t from unnest(array['pochta.sync', 'agent.transcript', 'crm.update']) t`);
  const slow = await holdTelegram(request, "-6906");
  try {
    await runCron(request, "outbox");
    expect(rows(shop.id, "status = 'processing'")).toBeLessThanOrEqual(20);
    expect(rows(shop.id, "attempts > 0")).toBe(2);
    expect(sql(`select topic from outbox where workspace_id = '${shop.id}' and topic not like 'telegram.%' and status <> 'done'`)).toEqual([]);
  } finally {
    await slow.release();
    exec(`delete from outbox where workspace_id = '${shop.id}'`);
  }
});
