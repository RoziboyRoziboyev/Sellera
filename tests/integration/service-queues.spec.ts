import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import { STACK_URL } from "./env";
import { advance, createLead, createShop, exec, externalCalls, holdTelegram, newBuyer, placeCod, resetExternal, runCron, sql, type Shop } from "./helpers";

// Pochta, GAPI va CRM navbati haqiqiy Postgres bilan (M79): vaqt yetmagan eski qator o'lmaydi va bir marta bajariladi.

const SERVICES = { pochta: "pochta.create", gapi: "agent.call", crm: "crm.upsert" } as const;
type Service = keyof typeof SERVICES;

/** Uch xizmat ham ulangan do'kon, tasdiqlangan COD buyurtma va har navbatda bitta qator. Kalitlar soxta. */
async function connectedShop(browser: Browser, key: string): Promise<Shop & { orderId: string }> {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const lead = await createLead(buyer, shop);
  await placeCod(buyer, lead.orderToken);
  advance(shop, lead.orderId, "confirm");
  const [shipment, call] = [randomUUID(), randomUUID()];
  const name = `${key}-${shop.slug}`;
  exec(`delete from outbox where workspace_id = '${shop.id}';
    insert into integrations(workspace_id, provider, status, config, secret_id) values
      ('${shop.id}', 'oson_pochta', 'connected', '{"key_version":"1"}', app_create_secret('{"api_key":"${name}"}', 'pochta-${name}')),
      ('${shop.id}', 'gapi', 'connected', '{"key_version":"1","line_id":"line","agent_id":"agent"}', app_create_secret('{"token":"${name}","function_secret":"s"}', 'gapi-${name}')),
      ('${shop.id}', 'crm_webhook', 'connected', '{"url":"https://crm.integration.example.com/${name}"}', app_create_secret('{"webhook_secret":"s"}', 'crm-${name}'));
    insert into pochta_districts(id, region_id, region_name, name_uz, active) values (1, 1, 'Toshkent shahri', 'Chilonzor tumani', true) on conflict do nothing;
    insert into pochta_shipments(id, workspace_id, order_id, seq, external_ref, state, district_id, weight_g, cod_tiyin, is_test)
      select '${shipment}', workspace_id, id, 1, upper(substr(replace(id::text, '-', ''), 1, 12)), 'creating', 1, 500, cod_tiyin, false from orders where id = '${lead.orderId}';
    insert into agent_calls(id, workspace_id, kind, state, test_phone) values ('${call}', '${shop.id}', 'test', 'queued', '998901112233');
    insert into outbox(workspace_id, topic, order_id, payload, dedupe_key) values
      ('${shop.id}', 'pochta.create', '${lead.orderId}', '{"shipment_id":"${shipment}","attempt_no":1}', 'it:p:${shipment}'),
      ('${shop.id}', 'agent.call', null, '{"call_id":"${call}"}', 'it:a:${call}'),
      ('${shop.id}', 'crm.upsert', '${lead.orderId}', '{"order_id":"${lead.orderId}"}', 'it:c:${lead.orderId}')`);
  return { ...shop, orderId: lead.orderId };
}

const state = (shop: Shop) =>
  Object.fromEntries(sql<{ topic: string; status: string; attempts: number }>(
    `select topic, status, attempts from outbox where workspace_id = '${shop.id}' and topic in ('pochta.create', 'agent.call', 'crm.upsert')`,
  ).map((r) => [r.topic, { status: r.status, attempts: r.attempts }]));
const all = (value: unknown) => Object.fromEntries(Object.values(SERVICES).map((topic) => [topic, value]));
/** Xizmatda shu do'kon uchun ochilgan narsalar: jo'natma, qo'ng'iroq, CRM hodisasi. */
async function created(request: APIRequestContext, service: Service, shop: Shop & { orderId: string }) {
  const ref = shop.orderId.replaceAll("-", "").slice(0, 12).toUpperCase();
  return (await externalCalls(request, service)).filter((c) =>
    service === "pochta" ? c.body.external_ref === ref : service === "crm" ? c.path.endsWith(shop.slug) : true);
}
const expireLocks = (shops: Shop[]) => {
  const ids = shops.map((s) => `'${s.id}'`).join(",");
  exec(`update outbox set locked_until = now() - interval '1 second' where status = 'processing' and workspace_id in (${ids});
    update outbox set next_attempt_at = now() where status = 'pending' and workspace_id in (${ids})`);
};

test("boshqa do'konlarning xizmati osilgan: 25 soatlik, attempts=7 qatorlar o'lmaydi, keyin ikki parallel ishchi bir martadan yuboradi", async ({ browser, request }) => {
  test.setTimeout(150_000);
  await resetExternal(request);
  exec("update outbox set next_attempt_at = now() + interval '1 hour' where status = 'pending'");
  const hung = [await connectedShop(browser, "osilgan"), await connectedShop(browser, "osilgan")];
  const shop = await connectedShop(browser, "soglom");
  exec(`update outbox set created_at = now() - interval '25 hours', attempts = 7 where workspace_id = '${shop.id}'`);

  const hold = await holdTelegram(request, "osilgan");
  const startedAt = Date.now();
  await runCron(request, "outbox");
  expect(Date.now() - startedAt).toBeGreaterThan(15_000); // uch xizmat ham haqiqatan osildi
  expect(Date.now() - startedAt).toBeLessThan(55_000);

  // So'rov ketmadi, urinish oshmadi, qator qulfda
  expect(state(shop)).toEqual(all({ status: "processing", attempts: 7 }));
  for (const service of Object.keys(SERVICES) as Service[]) expect(await created(request, service, shop)).toEqual([]);
  expect(sql(`select state, error_code from pochta_shipments where order_id = '${shop.orderId}'`)).toEqual([{ state: "creating", error_code: null }]);
  // Osilgan so'rov haqiqiy urinish
  expect(state(hung[0])).toEqual(all({ status: "pending", attempts: 1 }));

  await hold.release();
  expireLocks([shop, ...hung]);
  await Promise.all([runCron(request, "outbox"), runCron(request, "outbox")]);
  expect(state(shop)).toEqual(all({ status: "done", attempts: 7 }));
  expect(await created(request, "pochta", shop)).toHaveLength(1);
  expect(await created(request, "crm", shop)).toHaveLength(1);
  expect(sql(`select state from agent_calls where workspace_id = '${shop.id}'`)).toEqual([{ state: "dialing" }]);
  expect(sql(`select state, tracking is not null ok from pochta_shipments where order_id = '${shop.orderId}'`)).toEqual([{ state: "active", ok: true }]);

  // Javobsiz qolgan so'rovlar qayta yuborildi, lekin xizmatda ikkinchi jo'natma yoki qo'ng'iroq ochilmadi
  for (const other of hung) expect(state(other)).toMatchObject(all({ status: "done" }));
  const calls = sql<{ id: string }>(`select gapi_call_id id from agent_calls where workspace_id in ('${shop.id}', '${hung[0].id}', '${hung[1].id}')`);
  expect(new Set(calls.map((c) => c.id)).size).toBe(3);
  const parcels = sql<{ id: string }>(`select tracking id from pochta_shipments where workspace_id in ('${shop.id}', '${hung[0].id}', '${hung[1].id}')`);
  expect(new Set(parcels.map((c) => c.id)).size).toBe(3);
});

test("429: 24 soatdan eski qator ham darhol o'lmaydi, urinish sanaladi", async ({ browser, request }) => {
  await resetExternal(request);
  exec("update outbox set next_attempt_at = now() + interval '1 hour' where status = 'pending'");
  const shop = await connectedShop(browser, "band");
  exec(`update outbox set created_at = now() - interval '25 hours' where workspace_id = '${shop.id}'`);
  await request.post(`${STACK_URL}/control/fail`, { data: { pochta: 429, gapi: 429, crm: 429 } });
  await runCron(request, "outbox");
  expect(state(shop)).toEqual(all({ status: "pending", attempts: 1 }));
  await request.post(`${STACK_URL}/control/fail`, { data: {} });
  expireLocks([shop]);
  await runCron(request, "outbox");
  expect(state(shop)).toEqual(all({ status: "done", attempts: 1 }));
  expect(await created(request, "pochta", shop)).toHaveLength(1);
});
