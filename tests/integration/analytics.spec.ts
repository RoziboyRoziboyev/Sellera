import { expect, test, type Page } from "@playwright/test";
import { advance, createAdmin, createLead, createShop, exec, login, newBuyer, newPhone, placeCod, sql } from "./helpers";

const tashkentLocal = (ms: number) => new Date(ms + 5 * 3_600_000).toISOString().slice(0, 16);
const metric = (page: Page, key: string) => page.getByTestId("pilot-cohort").locator(`[data-metric="${key}"] dd`);

test("50 lid guruhi: sinov chiqadi, ikki haqiqiy buyurtma qoladi, guruh qotadi", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);

  // Brauzerdan bitta haqiqiy yo'l: tashrif va lid
  const page = await buyer.newPage();
  await page.goto(`/shop/${shop.slug}`);
  await expect.poll(() => sql<{ n: number }>(`select count(*)::int n from visits where workspace_id = '${shop.id}'`)[0].n).toBe(1);
  const phone = newPhone();
  const first = await createLead(buyer, shop, phone);
  await placeCod(buyer, first.orderToken);
  const second = await createLead(buyer, shop, phone);
  expect(second.orderId).not.toBe(first.orderId);
  const testOrder = await createLead(buyer, shop, undefined, { name: "Asoschi sinovi" });
  advance(shop, first.orderId, "confirm", "ship", "deliver");

  // Qolgan lidlar bazaga: 47 sayt + 3 forma, keyin yana 5 ta (guruhdan tashqari)
  exec(`insert into orders(workspace_id, public_token, idempotency_key, funnel_id, product_id, customer_id, offer_id, quantity,
      subtotal_tiyin, total_tiyin, customer_name, customer_phone, source, stage, fulfillment_status, created_at)
    select o.workspace_id, 'it-c-' || o.workspace_id || g, 'it-c-' || g, o.funnel_id, o.product_id, o.customer_id, o.offer_id, 1,
      o.subtotal_tiyin, o.total_tiyin, 'Guruh', o.customer_phone, case when g <= 3 then 'form' else 'site' end, 'placed',
      case when g <= 10 then 'cancelled' else 'new' end, now() + g * interval '1 millisecond'
    from orders o, generate_series(1, 53) g where o.id = '${first.orderId}';
    insert into visits(workspace_id, funnel_id, visitor_id) select '${shop.id}', '${shop.funnelId}', 'v' || g from generate_series(1, 99) g;`);

  const admin = await (await login(browser, createAdmin(), "admin")).newPage();
  const start = tashkentLocal(Date.now() - 3_600_000);
  const query = (extra = "") => `/admin/pilot?seller=${shop.slug}&funnel=${shop.slug}&start=${start}&exclude=${testOrder.orderNumber}${extra}`;
  await admin.goto(`/admin/pilot?seller=${shop.slug}`);
  const card = admin.getByTestId("pilot-cohort");
  await card.getByLabel("Mahsulot sahifasi").selectOption(shop.slug);
  await card.getByLabel("Pilot boshlangan vaqt (Toshkent)").fill(start);
  await card.getByLabel(/Sinov buyurtmalari raqami/).fill(String(testOrder.orderNumber));
  await card.getByLabel(/Reklama sarfi/).fill("900000");
  await card.getByRole("button", { name: "Hisoblash" }).click();

  await expect(card.getByText("50/50 lid, guruh to'ldi.")).toBeVisible();
  await expect(card.getByText(/Hisob olindi:/)).toBeVisible();
  await expect(metric(admin, "form")).toHaveText("3");
  await expect(metric(admin, "site")).toHaveText("47");
  await expect(metric(admin, "cancelled")).toHaveText("10");
  await expect(metric(admin, "delivered")).toHaveText("1");
  await expect(metric(admin, "confirmedPct")).toHaveText("2%");
  await expect(metric(admin, "costPerLead")).toHaveText("18 000 so'm");
  await expect(metric(admin, "roas")).toHaveText("0,17×");
  await card.locator("summary").click();
  await expect(card.getByRole("link", { name: `#${first.orderNumber}`, exact: true })).toBeVisible();
  await expect(card.getByRole("link", { name: `#${second.orderNumber}`, exact: true })).toBeVisible();
  await expect(card.getByRole("link", { name: `#${testOrder.orderNumber}`, exact: true })).toHaveCount(0);

  // Yangi lid guruhni o'zgartirmaydi, keyin yetkazilgani o'z guruhida qoladi
  await createLead(buyer, shop);
  advance(shop, second.orderId, "confirm");
  await admin.goto(query());
  await expect(card.getByText("50/50 lid, guruh to'ldi.")).toBeVisible();
  await expect(metric(admin, "confirmed")).toHaveText("2");
  await expect(metric(admin, "everConfirmed")).toHaveText("2");
  await expect(metric(admin, "costPerLead")).toHaveText("—");
  await expect(metric(admin, "roas")).toHaveText("—");
  expect(await admin.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  // Tasdiqlangani keyin bekor bo'ldi: hozirgi holatdan chiqadi, "bir marta tasdiqlangan" da qoladi
  advance(shop, second.orderId, "cancel");
  await admin.goto(query());
  await expect(metric(admin, "confirmed")).toHaveText("1");
  await expect(metric(admin, "everConfirmed")).toHaveText("2");
  await expect(metric(admin, "cancelledAfterConfirm")).toHaveText("1");
  await expect(metric(admin, "cancelled")).toHaveText("11");

  // Begona voronka va kelajakdagi vaqt: hisobot yo'q
  const other = createShop();
  await admin.goto(`/admin/pilot?seller=${shop.slug}&funnel=${other.slug}&start=${start}`);
  await expect(card.getByText("Sahifani va o'tib ketgan boshlanish vaqtini tanlang.")).toBeVisible();
  await admin.goto(`/admin/pilot?seller=${shop.slug}&from=2026-01-01&to=2026-12-31`);
  await expect(admin.getByText("92 kundan uzun")).toBeVisible();
});

test("reklama hisoboti: Toshkent kuni chegarasi, belgisiz lid, bo'sh davr", async ({ browser }) => {
  const shop = createShop();
  const buyer = await newBuyer(browser);
  const inside = await createLead(buyer, shop, undefined, { utm: { campaign: "Yanvar" }, fb: { campaignId: "77" } });
  const unmarked = await createLead(buyer, shop);
  const before = await createLead(buyer, shop, undefined, { utm: { campaign: "Yanvar" }, fb: { campaignId: "77" } });
  // 2027-01-01 Toshkent: 31-dekabr 19:00 UTC dan 1-yanvar 19:00 UTC gacha, oxirgisi kirmaydi
  exec(`update orders set created_at = '2026-12-31T19:00:00Z' where id = '${inside.orderId}';
    update orders set created_at = '2027-01-01T18:59:59.999Z' where id = '${unmarked.orderId}';
    update orders set created_at = '2027-01-01T19:00:00Z' where id = '${before.orderId}'`);
  const owner = await (await login(browser, shop.owner)).newPage();
  await owner.goto("/kabinet/reklama?from=2027-01-01&to=2027-01-01");
  const list = owner.getByTestId("ad-report-list").locator("li");
  await expect(list).toHaveCount(3);
  await expect(list.filter({ hasText: "Yanvar" })).toContainText(/Lid\w*\s*1/);
  await expect(list.last()).toContainText(/Lid\w*\s*2/);
  await expect(owner.getByText(/ustunlarni bir-biriga qo'shmang/i)).toBeVisible();
  // Telefonda ham bekor soni ko'rinadi: izoh tasdiqdan keyin bekor bo'lganini shu yerdan qidirishni aytadi
  advance(shop, inside.orderId, "confirm", "cancel");
  await owner.reload();
  await expect(list.filter({ hasText: "Yanvar" })).toContainText(/Tasdiqlangan\s*0.*Bekor: 1 ·/);
  await expect(list.last()).toContainText("Bekor: 1 ·");
  expect(await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await owner.goto("/kabinet/reklama?from=2026-11-01&to=2026-11-02");
  await expect(owner.getByTestId("ad-report-list")).toHaveCount(0);
});
