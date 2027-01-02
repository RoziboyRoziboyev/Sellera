import { execFile, execFileSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { ADMIN_EMAIL, APP_URL, CRON_SECRET, DB_URL, PASSWORD, STACK_URL } from "./env";

/** SQL natijasi JSON qatorlar sifatida. Qiymatlar faqat testning o'zidan keladi. */
export function sql<T = Record<string, unknown>>(query: string): T[] {
  const out = execFileSync(
    "psql",
    [DB_URL, "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", `select coalesce(json_agg(r), '[]') from (${query}) r`],
    { encoding: "utf8" },
  );
  return JSON.parse(out) as T[];
}

export function exec(statement: string): void {
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-q", "-c", statement], { encoding: "utf8" });
}

/**
 * Boshqa odamning amali: tranzaksiya ochiladi, `statement` bajariladi va `holdMs` qulfda turadi.
 * Qaytgan `locked` bajarilgach sinovdagi so'rov shu qulfga uriladi: poyga har safar bir xil takrorlanadi.
 */
export async function holdTransaction(statement: string, holdMs = 2500): Promise<{ done: Promise<void> }> {
  const tag = `hold_${randomUUID().slice(0, 8)}`;
  const done = new Promise<void>((resolve, reject) => {
    execFile(
      "psql",
      [DB_URL, "-v", "ON_ERROR_STOP=1", "-q", "-c", `set application_name = '${tag}'`, "-c", `begin; ${statement}; select pg_sleep(${holdMs / 1000}); commit;`],
      (error) => (error ? reject(error) : resolve()),
    );
  });
  done.catch(() => {});
  await expect
    .poll(() => sql(`select 1 from pg_stat_activity where application_name = '${tag}' and wait_event = 'PgSleep'`).length)
    .toBe(1);
  return { done };
}

export interface Shop {
  id: string;
  slug: string;
  name: string;
  funnelId: string;
  offers: { id: string; quantity: number; soum: number }[];
  owner: string;
  operators: string[];
}

const CONTENT = {
  headline: "Sinov mahsuloti",
  images: ["/demo-watch.svg"],
  seller: {
    legalName: "YaTT Sinov",
    phone: "998901112233",
    address: "Toshkent, Sinov ko'chasi 1",
    email: "sinov@integration.test",
    returnPolicy: "Nuqsonli mahsulot almashtiriladi.",
  },
};

/** Har test o'z do'konini ochadi: testlar bir-birining soniga ta'sir qilmaydi. */
export function createShop(options: { deliverySoum?: number; status?: "draft" | "active"; chatId?: number } = {}): Shop {
  const id = randomUUID();
  const funnelId = randomUUID();
  const productId = randomUUID();
  const slug = `it-${id.slice(0, 8)}`;
  const offers = [
    { id: randomUUID(), quantity: 1, soum: 150_000 },
    { id: randomUUID(), quantity: 2, soum: 270_000 },
  ];
  const owner = `owner-${slug}@integration.test`;
  const operators = [`op1-${slug}@integration.test`, `op2-${slug}@integration.test`];
  const members = [[owner, "owner"], ...operators.map((email) => [email, "operator"])];
  const content = JSON.stringify(CONTENT).replace(/'/g, "''");
  exec(`begin;
    -- Ishlab turgan bazada qayta yurgizilsa guruh raqami band bo'lmasin
    update workspaces set telegram_chat_id = null where telegram_chat_id = ${options.chatId ?? "null"};
    insert into workspaces(id, name, slug, telegram_chat_id)
      values ('${id}', 'Do''kon ${slug}', '${slug}', ${options.chatId ?? "null"});
    insert into products(id, workspace_id, name) values ('${productId}', '${id}', 'Mahsulot ${slug}');
    insert into funnels(id, workspace_id, product_id, slug, status, content, price_tiyin, delivery_fee_tiyin, payment_settings)
      values ('${funnelId}', '${id}', '${productId}', '${slug}', '${options.status ?? "active"}', '${content}', 15000000,
        ${(options.deliverySoum ?? 0) * 100}, '{"methods":["cod"],"prepay":{"enabled":false},"online_incentive":{"type":"none","value":0}}');
    ${offers.map((o, i) => `insert into funnel_offers(id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
      values ('${o.id}', '${id}', '${funnelId}', '${o.quantity} dona', ${o.quantity}, ${o.soum * 100}, ${i === 0}, ${i});`).join("\n")}
    ${members.map(([email, role]) => `with u as (insert into auth.users(email) values ('${email}') returning id)
      insert into workspace_members(workspace_id, user_id, role, email, must_change_password)
      select '${id}', id, '${role}', '${email}', false from u;`).join("\n")}
    commit;`);
  return { id, slug, name: `Do'kon ${slug}`, funnelId, offers, owner, operators };
}

export async function resetExternal(request: APIRequestContext): Promise<void> {
  await request.post(`${STACK_URL}/control/reset`);
}

export async function externalCalls(request: APIRequestContext, service: "telegram" | "meta" | "pochta" | "gapi" | "crm") {
  const all = (await (await request.get(`${STACK_URL}/control/calls`)).json()) as {
    service: string;
    path: string;
    body: Record<string, unknown>;
  }[];
  return all.filter((call) => call.service === service);
}

const octet = () => randomInt(1, 250);
/** Har xaridor alohida IP: daqiqalik cheklov testlarni aralashtirmasin. */
export async function newBuyer(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  return browser.newContext({
    baseURL: APP_URL,
    viewport: { width: 390, height: 844 },
    ...options,
    extraHTTPHeaders: { "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` },
  });
}

/** Kabinet yoki admin sessiyasi: haqiqiy kirish yo'li orqali. */
export async function login(
  browser: Browser,
  email: string,
  area: "kabinet" | "admin" = "kabinet",
  password = PASSWORD,
): Promise<BrowserContext> {
  const context = await newBuyer(browser);
  const res = await context.request.post(`/api/${area}/login`, {
    data: { email, password },
    headers: { origin: APP_URL },
  });
  expect(res.status(), await res.text()).toBe(200);
  return context;
}

export function createAdmin(): string {
  exec(`insert into auth.users(email) values ('${ADMIN_EMAIL}') on conflict (email) do nothing`);
  return ADMIN_EMAIL;
}

export const newPhone = () => `99890${randomInt(1_000_000, 9_999_999)}`;

export function leadBody(shop: Shop, phone: string, extra: Record<string, unknown> = {}) {
  return {
    funnelId: shop.funnelId,
    idempotencyKey: randomUUID(),
    offerId: shop.offers[0].id,
    name: "Sinov Xaridor",
    phone,
    ...extra,
  };
}

export async function createLead(
  context: BrowserContext,
  shop: Shop,
  phone = newPhone(),
  extra: Record<string, unknown> = {},
): Promise<{ orderToken: string; orderNumber: number; orderId: string }> {
  const res = await context.request.post("/api/v1/orders", { data: leadBody(shop, phone, extra) });
  expect(res.status(), await res.text()).toBe(201);
  const { data } = (await res.json()) as { data: { orderToken: string; orderNumber: number; eventId: string } };
  return { ...data, orderId: data.eventId.split(":")[0] };
}

export async function placeCod(context: BrowserContext, token: string): Promise<void> {
  const res = await context.request.post(`/api/v1/orders/${token}/pay`, {
    data: { method: "cod", address: { region: "Toshkent shahri", district: "Chilonzor tumani" } },
  });
  expect(res.status(), await res.text()).toBe(200);
}

export async function runCron(request: APIRequestContext, job: string) {
  const res = await request.post(`${APP_URL}/api/cron/${job}`, {
    headers: { authorization: `Bearer ${CRON_SECRET}` },
    timeout: 60_000,
  });
  expect(res.status(), await res.text()).toBe(200);
  return ((await res.json()) as { data: Record<string, number> }).data;
}

/** Kabinetdagi amal: tugma → savol → "Ha". */
export async function operatorAction(page: Page, button: string): Promise<void> {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("button", { name: "Ha", exact: true }).click();
}

type OrderAction = "confirm" | "cancel" | "ship" | "deliver" | "return";
/** Operator amallari ekransiz: kabinet chaqiradigan RPC'larning o'zi. */
export function advance(shop: Shop, orderId: string, ...actions: OrderAction[]): void {
  for (const action of actions) {
    exec(
      action === "confirm" || action === "cancel"
        ? `select public.apply_telegram_action('${shop.id}', '${orderId}', '${action}', 'seller:${shop.operators[0]}', null, ${action === "cancel" ? "'refused'" : "null"})`
        : `select public.apply_fulfillment_action('${shop.id}', '${orderId}', '${action}', 'seller:${shop.operators[0]}', null, null)`,
    );
  }
}

/** Do'konga Pixel va CAPI ulaydi. So'rovlar soxta serverga ketadi. */
export function connectMeta(shop: Shop, config: Record<string, unknown> = { currency: "UZS" }): void {
  exec(`update workspaces set meta_pixel_id = '123456789012345' where id = '${shop.id}';
    insert into integrations(workspace_id, provider, status, config, secret_id)
    values ('${shop.id}', 'meta_capi', 'connected', '${JSON.stringify(config)}', app_create_secret('{"access_token":"sinov-token"}', 'meta-${shop.slug}'));`);
}

/** Soxta xizmatni ishdan chiqaradi: {"telegram": 502}. Bo'sh obyekt tiklaydi. */
export async function breakExternal(request: APIRequestContext, failures: Partial<Record<"telegram" | "meta", number>>) {
  await request.post(`${STACK_URL}/control/fail`, { data: failures });
}

/**
 * Sekin tarmoq: matnida `match` bor Telegram so'rovi `release` gacha yetib bormaydi, qolganlari o'tadi.
 * Kechikish tartibi shu bilan har safar bir xil.
 */
export async function holdTelegram(request: APIRequestContext, match: string, ms?: number) {
  await request.post(`${STACK_URL}/control/hold`, { data: { match, ms } });
  const count = async () => (await (await request.get(`${STACK_URL}/control/held`)).json()) as number;
  return {
    waiting: () => expect.poll(count, { timeout: 10_000 }).toBeGreaterThan(0),
    release: () => request.post(`${STACK_URL}/control/release`),
  };
}

/** Kimdir kartani guruhdan o'chirdi. */
export async function deleteCard(request: APIRequestContext, id: number): Promise<void> {
  await request.post(`${STACK_URL}/control/gone`, { data: { id } });
}

/** Keyingi cron'ni kutmasdan, kutayotgan xabarlarni hozir yuboriladigan qiladi. */
export function makeOutboxDue(shop: Shop): void {
  exec(`update outbox set next_attempt_at = now() where workspace_id = '${shop.id}' and status = 'pending'`);
}
