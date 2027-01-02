import { expect, test } from "@playwright/test";
import {
  breakExternal, createAdmin, createLead, createShop, exec, externalCalls, login, makeOutboxDue, newBuyer, placeCod, resetExternal, runCron, sql, type Shop,
} from "./helpers";

const queue = (orderId: string) =>
  sql<{ topic: string; status: string; attempts: number; last_error: string | null }>(
    `select topic, status, attempts, last_error from outbox where order_id = '${orderId}' order by id`,
  );
const pileUp = (shop: Shop, orderId: string, n: number) =>
  exec(`insert into outbox(workspace_id, topic, order_id, payload, dedupe_key)
    select '${shop.id}', 'telegram.reply', '${orderId}', jsonb_build_object('order_id', '${orderId}', 'kind', 'late_payment'), 'it:' || g || ':${orderId}'
    from generate_series(1, ${n}) g`);

test.beforeEach(async ({ request }) => {
  await resetExternal(request);
  exec("delete from outbox where status in ('pending', 'processing')");
});

test("Telegram javob bermaydi: buyurtma kabinetda, tiklangach bitta xabar", async ({ browser, request }) => {
  const shop = createShop({ chatId: -5101 });
  await breakExternal(request, { telegram: 502 });
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop, undefined, { name: "Uzilish Mijozi" });
  await expect.poll(() => queue(order.orderId).find((row) => row.topic === "telegram.send")).toMatchObject({ status: "pending", attempts: 1 });
  await placeCod(buyer, order.orderToken);
  const owner = await (await login(browser, shop.owner)).newPage();
  await owner.goto("/kabinet/buyurtmalar");
  await expect(owner.getByText("Uzilish Mijozi")).toBeVisible();

  await breakExternal(request, {});
  for (let i = 0; i < 3; i += 1) {
    makeOutboxDue(shop);
    await runCron(request, "outbox");
  }
  const sent = (await externalCalls(request, "telegram")).filter((call) => call.path === "/sendMessage");
  expect(sent).toHaveLength(1);
  expect(queue(order.orderId).filter((row) => row.status !== "done")).toHaveLength(0);
});

test("Telegram ulanmagan: xato emas, 'no_chat' belgisi bilan yopiladi va yo'qolgan lid sanalmaydi", async ({ browser, request }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  await expect.poll(() => queue(order.orderId).find((row) => row.topic === "telegram.send")).toMatchObject({ status: "done", last_error: "no_chat", attempts: 0 });
  exec(`update orders set created_at = now() - interval '10 minutes' where id = '${order.orderId}'`);
  expect(sql<{ lost: number }>(`select (pilot_metrics('${shop.id}', now() - interval '1 day', now())->>'tg_lost')::int lost`)).toEqual([{ lost: 0 }]);
  expect(await externalCalls(request, "telegram")).toHaveLength(0);
});

test("CRM uzilgan: lid saqlanadi, Telegram ketadi, CRM xabari qayta urinish uchun qoladi", async ({ browser, request }) => {
  const shop = createShop({ chatId: -5102 });
  exec(`insert into integrations(workspace_id, provider, status, config, secret_id) values ('${shop.id}', 'crm_webhook', 'connected',
    '{"url":"https://crm.invalid/hook","connected_at":"2027-01-01T00:00:00Z"}', app_create_secret('{"webhook_secret":"sinov"}', 'crm-${shop.slug}'))`);
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  await runCron(request, "outbox");
  expect(queue(order.orderId).find((row) => row.topic === "crm.upsert")).toMatchObject({ status: "pending", attempts: 1 });
  expect(queue(order.orderId).find((row) => row.topic === "telegram.send")).toMatchObject({ status: "done" });
  expect(sql(`select status from integrations where workspace_id = '${shop.id}' and provider = 'crm_webhook'`)).toEqual([{ status: "error" }]);
  expect(sql(`select stage from orders where id = '${order.orderId}'`)).toHaveLength(1);
});

test("bitta do'konda 200 xabar yig'ildi: boshqa do'kon navbatini kutmaydi, hech narsa takrorlanmaydi", async ({ browser, request }) => {
  const busy = createShop({ chatId: -5103 });
  const other = createShop({ chatId: -5104 });
  const buyer = await newBuyer(browser);
  const [a, b] = [await createLead(buyer, busy), await createLead(buyer, other)];
  await expect.poll(() => [a, b].every((o) => queue(o.orderId).some((row) => row.topic === "telegram.send" && row.status === "done"))).toBe(true);
  await resetExternal(request);
  pileUp(busy, a.orderId, 200);
  pileUp(other, b.orderId, 2);

  // Ikki worker bir vaqtda (cron ustma-ust tushgan holat)
  await Promise.all([runCron(request, "outbox"), runCron(request, "outbox")]);
  const chats = (await externalCalls(request, "telegram")).filter((c) => c.path === "/sendMessage").map((c) => c.body.chat_id);
  expect(chats.filter((id) => id === -5103)).toHaveLength(200);
  expect(chats.filter((id) => id === -5104)).toHaveLength(2);
  expect(chats.lastIndexOf(-5104)).toBeLessThan(30);
});

test("katta navbat: 1 200 xabar va ikki worker, qulfi yo'qolgan xabar ham navbatida ketadi", async ({ browser, request }) => {
  const busy = createShop({ chatId: -5106 });
  const other = createShop({ chatId: -5107 });
  const buyer = await newBuyer(browser);
  const [a, b] = [await createLead(buyer, busy), await createLead(buyer, other)];
  await expect.poll(() => [a, b].every((o) => queue(o.orderId).some((row) => row.topic === "telegram.send" && row.status === "done"))).toBe(true);
  await resetExternal(request);
  // B ning xabarlari birinchi 1 000 talik oynadan tashqarida; ulardan biri worker o'chib qolgan paytdagi holatda
  pileUp(busy, a.orderId, 1200);
  pileUp(other, b.orderId, 3);
  exec(`update outbox set status = 'processing', locked_until = null where dedupe_key = 'it:3:${b.orderId}'`);

  await Promise.all([runCron(request, "outbox"), runCron(request, "outbox")]);
  const chats = (await externalCalls(request, "telegram")).filter((c) => c.path === "/sendMessage").map((c) => c.body.chat_id);
  expect(chats.filter((id) => id === -5107)).toHaveLength(3);
  expect(chats.lastIndexOf(-5107)).toBeLessThan(30);
  // Vaqt tugasa qolgani keyingi cron'ga qoladi, lekin yuborilgani bir martadan
  const done = sql<{ n: number }>(`select count(*)::int n from outbox where dedupe_key like 'it:%' and order_id = '${a.orderId}' and status = 'done'`)[0].n;
  expect(done).toBeGreaterThan(200);
  expect(chats.filter((id) => id === -5106)).toHaveLength(done);
});

test("ogohlantirish: ops guruhi yo'q bo'lsa navbatga tushmaydi, admin sahifada ko'rinadi", async ({ browser, request }) => {
  const shop = createShop({ chatId: -5105 });
  const buyer = await newBuyer(browser);
  await breakExternal(request, { telegram: 400 });
  const order = await createLead(buyer, shop);
  await expect.poll(() => queue(order.orderId).find((row) => row.topic === "telegram.send")?.status).toBe("dead");
  exec(`update orders set created_at = now() - interval '10 minutes' where id = '${order.orderId}'`);

  expect((await runCron(request, "ops-alerts")).enqueued).toBe(0);
  const admin = await (await login(browser, createAdmin(), "admin")).newPage();
  await admin.goto(`/admin/pilot?seller=${shop.slug}`);
  await expect(admin.getByRole("link", { name: `#${order.orderNumber}` })).toBeVisible();

  exec("insert into platform_settings(id, ops_chat_id) values (1, -5999) on conflict (id) do update set ops_chat_id = -5999");
  try {
    await breakExternal(request, {});
    expect((await runCron(request, "ops-alerts")).enqueued).toBeGreaterThan(0);
    await runCron(request, "outbox");
    const alerts = (await externalCalls(request, "telegram")).filter((c) => c.body.chat_id === -5999);
    expect(alerts.some((c) => String(c.body.text).includes(`#${order.orderNumber}`))).toBe(true);
    // Ikkinchi cron shu muammoni takror yubormaydi
    const before = alerts.length;
    await runCron(request, "ops-alerts");
    await runCron(request, "outbox");
    expect((await externalCalls(request, "telegram")).filter((c) => c.body.chat_id === -5999 && String(c.body.text).includes(`#${order.orderNumber}`)).length).toBeLessThanOrEqual(before);
  } finally {
    exec("update platform_settings set ops_chat_id = null where id = 1");
  }
});

test("kechikish nazorati: qulfda kutib qolgan xabar ham eng eski yoshga kiradi", async ({ browser }) => {
  const shop = createShop();
  exec(`insert into outbox(workspace_id, topic, payload, dedupe_key, status, locked_until, created_at, next_attempt_at)
    values ('${shop.id}', 'telegram.reply', '{}', 'it-stuck:${shop.id}', 'processing', now() + interval '10 minutes', now() - interval '5000 seconds', now())`);
  try {
    const admin = await (await login(browser, createAdmin(), "admin")).newPage();
    await admin.goto("/admin/health");
    const row = admin.getByRole("row").filter({ hasText: "telegram.reply" }).filter({ hasText: "Jarayonda" });
    await expect(row).toHaveCount(1);
    expect(Number((await row.getByRole("cell").last().innerText()).replace(/\D/g, ""))).toBeGreaterThanOrEqual(5000);
  } finally {
    exec(`delete from outbox where workspace_id = '${shop.id}'`);
  }
});
