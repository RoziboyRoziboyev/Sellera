import { expect, test, type Page } from "@playwright/test";
import {
  advance, breakExternal, connectMeta, createLead, createShop, exec, externalCalls, makeOutboxDue, newBuyer, newPhone, placeCod, resetExternal, runCron, sql,
} from "./helpers";

interface MetaEvent {
  event_name: string;
  event_id: string;
  event_time: number;
  custom_data: { value: number; currency: string; payment_method?: string };
  user_data: Record<string, unknown>;
}

const pixelCalls = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { fbq?: { queue?: ArrayLike<unknown>[] } }).fbq?.queue ?? [])
      .map((call) => Array.from(call))
      .filter((call) => call[0] === "track")
      .map(([, name, params, options]) => ({
        name: name as string,
        params: (params ?? {}) as { value?: number; currency?: string },
        eventId: (options as { eventID?: string } | undefined)?.eventID,
      })),
  );

test.beforeEach(async ({ request }) => resetExternal(request));

async function serverEvents(request: Parameters<typeof externalCalls>[0]): Promise<MetaEvent[]> {
  return (await externalCalls(request, "meta")).flatMap((call) => call.body.data as MetaEvent[]);
}

test("COD: Lead va InitiateCheckout juft ID bilan, Purchase faqat yetkazilganda bir marta serverdan", async ({ browser, request }) => {
  const shop = createShop();
  connectMeta(shop, { currency: "USD", usd_rate_uzs: 12500 });
  const buyer = await newBuyer(browser);
  const page = await buyer.newPage();
  await page.route(/facebook\.(net|com)/, (route) => route.abort());
  await page.goto(
    `/shop/${shop.slug}?utm_source=ig&utm_medium=paid&utm_campaign=Kampaniya&utm_term=Guruh&utm_content=Elon` +
      "&fb_campaign_id=111&fb_adset_id=222&fb_ad_id=333&fbclid=IwAR_sinov",
  );
  await expect(page.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
  await page.locator("#customer-name").fill("Aziza");
  await page.locator("#customer-phone").fill(`+${newPhone()}`);
  await page.locator("#order-form button[type=submit]").click();
  await expect(page).toHaveURL(/\/checkout\?t=/);
  await expect.poll(async () => (await serverEvents(request)).map((e) => e.event_name).sort()).toEqual(["InitiateCheckout", "Lead"]);

  const browserEvents = await pixelCalls(page);
  for (const event of await serverEvents(request)) {
    const twins = browserEvents.filter((call) => call.name === event.event_name);
    expect(twins, event.event_name).toHaveLength(1);
    expect(twins[0].eventId).toBe(event.event_id);
    // 150 000 / 12 500: so'm qiymati USD deb ketmaydi
    expect(event.custom_data).toMatchObject({ value: 12, currency: "USD" });
    expect(twins[0].params).toMatchObject({ value: 12, currency: "USD" });
    expect(JSON.stringify(event.user_data)).not.toMatch(/Aziza|99890/);
  }

  const order = sql<Record<string, string>>(`select id, public_token, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
    fb_campaign_id, fb_adset_id, fb_ad_id, fbclid, landing_url from orders where workspace_id = '${shop.id}'`)[0];
  expect(order).toMatchObject({
    utm_source: "ig", utm_medium: "paid", utm_campaign: "Kampaniya", utm_term: "Guruh", utm_content: "Elon",
    fb_campaign_id: "111", fb_adset_id: "222", fb_ad_id: "333", fbclid: "IwAR_sinov",
  });

  const purchases = async () => (await serverEvents(request)).filter((e) => e.event_name === "Purchase");
  await placeCod(buyer, order.public_token);
  advance(shop, order.id, "confirm", "ship");
  await runCron(request, "outbox");
  expect(await purchases()).toHaveLength(0);

  advance(shop, order.id, "deliver", "deliver");
  await runCron(request, "outbox");
  await runCron(request, "outbox");
  expect(await purchases()).toHaveLength(1);
  expect((await purchases())[0]).toMatchObject({
    event_id: `${order.id}:Purchase`,
    custom_data: { value: 12, currency: "USD", payment_method: "cod" },
  });

  // Xaridor havolani keyin ochsa, brauzer ikkinchi sotuvni yubormaydi
  await page.goto(`/shop/${shop.slug}/result?t=${order.public_token}`);
  await expect(page.getByRole("heading", { name: /Rahmat/ })).toBeVisible();
  await expect.poll(async () => (await pixelCalls(page)).map((c) => c.name)).toContain("PageView");
  await page.waitForTimeout(1_000);
  expect((await pixelCalls(page)).filter((c) => c.name === "Purchase")).toHaveLength(0);
});

test("onlayn to'langan buyurtma boshqa brauzerda: yangi to'lovda Purchase bir xil ID bilan, eskisida yo'q", async ({ browser }) => {
  const shop = createShop();
  connectMeta(shop);
  const order = await createLead(await newBuyer(browser), shop);
  const open = async (paidAgo: string | null) => {
    exec(`update orders set stage = 'placed', payment_method = 'atmos_full', payment_status = 'paid', paid_tiyin = total_tiyin,
      paid_at = ${paidAgo ? `now() - interval '${paidAgo}'` : "null"} where id = '${order.orderId}'`);
    // Har safar toza brauzer: localStorage bo'sh
    const page = await (await newBuyer(browser)).newPage();
    await page.route(/facebook\.(net|com)/, (route) => route.abort());
    await page.goto(`/shop/${shop.slug}/result?t=${order.orderToken}`);
    await expect(page.getByRole("heading", { name: /Rahmat/ })).toBeVisible();
    await expect.poll(async () => (await pixelCalls(page)).map((c) => c.name)).toContain("PageView");
    await page.waitForTimeout(700);
    return (await pixelCalls(page)).filter((c) => c.name === "Purchase").map((c) => c.eventId);
  };
  expect(await open("2 minutes")).toEqual([`${order.orderId}:Purchase`]);
  expect(await open("25 hours")).toEqual([]);
  expect(await open("3 days")).toEqual([]);
  expect(await open(null)).toEqual([]);
});

test("bekor va qaytgan buyurtmada Purchase yo'q", async ({ browser, request }) => {
  const shop = createShop();
  connectMeta(shop);
  const buyer = await newBuyer(browser);
  const [cancelled, returned] = [await createLead(buyer, shop), await createLead(buyer, shop)];
  await placeCod(buyer, cancelled.orderToken);
  await placeCod(buyer, returned.orderToken);
  advance(shop, cancelled.orderId, "confirm", "cancel");
  advance(shop, returned.orderId, "confirm", "ship", "return");
  await runCron(request, "outbox");
  const names = (await serverEvents(request)).map((e) => e.event_name);
  expect(names.filter((n) => n === "Lead")).toHaveLength(2);
  expect(names).not.toContain("Purchase");
  expect(sql(`select count(*)::int n from outbox where workspace_id = '${shop.id}' and dedupe_key like 'capi:Purchase:%'`)).toEqual([{ n: 0 }]);
});

test("USD kursi yo'q: so'm summasi USD deb yuborilmaydi", async ({ browser, request }) => {
  const shop = createShop();
  connectMeta(shop, { currency: "USD" });
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  await expect
    .poll(() => sql<{ status: string }>(`select status from capi_events where order_id = '${order.orderId}'`))
    .toEqual([{ status: "skipped" }]);
  expect(await serverEvents(request)).toHaveLength(0);
});

test("Meta va Telegram ishlamasa ham lid saqlanadi, tiklangach bir martadan yuboriladi", async ({ browser, request }) => {
  const shop = createShop({ chatId: -4001 });
  connectMeta(shop);
  await breakExternal(request, { meta: 503, telegram: 502 });
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  await placeCod(buyer, order.orderToken);
  expect(sql(`select stage from orders where id = '${order.orderId}'`)).toEqual([{ stage: "placed" }]);
  await expect
    .poll(() => sql<{ n: number }>(`select count(*)::int n from outbox where order_id = '${order.orderId}' and attempts > 0 and status = 'pending'`)[0].n)
    .toBeGreaterThanOrEqual(2);

  await breakExternal(request, {});
  for (let i = 0; i < 3; i += 1) {
    makeOutboxDue(shop);
    await runCron(request, "outbox");
  }
  expect((await serverEvents(request)).filter((e) => e.event_name === "Lead")).toHaveLength(1);
  expect((await externalCalls(request, "telegram")).filter((c) => c.path === "/sendMessage" && c.body.chat_id === -4001)).toHaveLength(1);
  exec(`delete from outbox where workspace_id = '${shop.id}'`);
});
