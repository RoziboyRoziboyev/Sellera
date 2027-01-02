import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { appEnv } from "./env";
import {
  advance, createAdmin, createLead, createShop, exec, externalCalls, login, newBuyer, newPhone, operatorAction, placeCod, resetExternal,
  runCron, sql,
} from "./helpers";

// Pilotdan oldingi repetitsiya (M70–M76): asoschi, sotuvchi, operator va xaridor yo'li boshidan oxirigacha,
// haqiqiy baza va ekranlar orqali. Hamma nom va raqam o'ylab topilgan.

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const soum = (n: number) => `${String(n).replace(/\B(?=(\d{3})+$)/g, " ")} so'm`;

/** Vaqtinchalik parol bilan kiradi va majburiy almashtirishdan o'tadi. */
async function firstLogin(browser: Browser, email: string, temporary: string): Promise<Page> {
  const page = await (await login(browser, email, "kabinet", temporary)).newPage();
  await page.goto("/kabinet/buyurtmalar");
  await expect(page).toHaveURL(/\/kabinet\/parol$/);
  await page.locator("#currentPassword").fill(temporary);
  await page.locator("#newPassword").fill("yangi-sinov-paroli");
  await page.locator("#confirmPassword").fill("yangi-sinov-paroli");
  await page.getByRole("button", { name: "Parolni saqlash" }).click();
  await expect(page).not.toHaveURL(/parol/);
  return page;
}

async function addMember(page: Page, email: string): Promise<string> {
  await page.locator("#member-email").fill(email);
  await page.locator("form", { has: page.locator("#member-email") }).getByRole("button").click();
  const issued = page.getByText(/^Vaqtinchalik parol/).locator("..").locator("code");
  await expect(issued).toBeVisible();
  return (await issued.innerText()).trim();
}

/** Xaridor: reklama havolasi → paket → lid → manzil → COD. Har ekrandagi jami summa qaytadi. */
async function buy(browser: Browser, url: string, offerIndex: number, total: number, name: string): Promise<void> {
  const page = await (await newBuyer(browser)).newPage();
  await page.goto(url);
  await expect(page.locator("#order-form")).toHaveAttribute("data-hydrated", "true");
  await page.getByTestId(`offer-card-${offerIndex}`).click();
  await page.locator("#customer-name").fill(name);
  await page.locator("#customer-phone").fill(`+${newPhone()}`);
  await page.locator("#order-form button[type=submit]").click();
  await expect(page).toHaveURL(/\/checkout\?t=/);
  await expect(page.getByTestId("method-card-cod")).toContainText(soum(total));
  await page.getByTestId("region-select").click();
  await page.getByRole("option", { name: "Toshkent shahri" }).click();
  await page.getByTestId("district-select").click();
  await page.getByRole("option").first().click();
  await page.getByRole("button", { name: "Buyurtmani tasdiqlash" }).click();
  await expect(page).toHaveURL(/\/result\?t=/);
}

test("noldan: asoschi do'kon ochadi, sotuvchi sahifa yoqadi, operator lidni ko'radi, summalar hamma joyda bir xil", async ({ browser, request }) => {
  test.setTimeout(120_000);
  await resetExternal(request);
  const slug = `noldan-${Date.now().toString(36)}`;
  const stranger = createShop({ chatId: -7002 });

  // Asoschi: do'kon va egasining kirishi
  const admin = await (await login(browser, createAdmin(), "admin")).newPage();
  await admin.goto("/admin/sellers/new");
  await admin.locator("#seller-name").fill("Noldan Market");
  await admin.locator("#seller-slug").fill(slug);
  await admin.getByRole("button", { name: "Do'kon yaratish" }).click();
  await expect(admin).toHaveURL(new RegExp(`/admin/sellers/${slug}`));
  const ownerEmail = `egasi-${slug}@integration.test`;
  const owner = await firstLogin(browser, ownerEmail, await addMember(admin, ownerEmail));
  const shopId = sql<{ id: string }>(`select id from workspaces where slug = '${slug}'`)[0].id;

  // Egasi: operator va mahsulot sahifasi
  await owner.goto("/kabinet/sozlamalar");
  const operatorEmail = `operator-${slug}@integration.test`;
  const operator = await firstLogin(browser, operatorEmail, await addMember(owner, operatorEmail));
  await owner.goto("/kabinet/voronkalar/yangi");
  await owner.locator("#new-name").fill("Sinov choynagi");
  await owner.locator("#new-price").fill("149000");
  await owner.locator("#new-delivery").fill("25000");
  await owner.getByRole("button", { name: "Davom etish" }).click();
  await expect(owner.locator("#ed-name")).toBeVisible({ timeout: 15_000 });
  for (const [id, value] of [
    ["legalName", "YaTT Sinov"], ["address", "Toshkent, 1-uy"], ["email", "sinov@integration.test"],
    ["phone", "+998 90 123 45 67"], ["return", "7 kun ichida qaytariladi."],
  ]) {
    await owner.locator(`#ed-s-${id}`).fill(value);
  }
  await owner.locator("input[type=file]").setInputFiles([{ name: "choynak.png", mimeType: "image/png", buffer: PNG }]);
  await expect(owner.getByRole("main").getByText("Asosiy", { exact: true })).toBeVisible();
  await owner.getByRole("button", { name: "Paket qo'shish" }).click();
  await owner.locator("#of-1-qty").fill("2");
  await owner.locator("#of-1-price").fill("269000");
  await owner.getByRole("button", { name: "Saqlash", exact: true }).click();
  await expect(owner.getByText("Saqlandi", { exact: true })).toBeVisible();
  await owner.getByRole("button", { name: "Sahifani yoqish" }).click();
  await expect.poll(() => sql(`select status from funnels where workspace_id = '${shopId}'`)).toEqual([{ status: "active" }]);

  // Reklama havolasi kabinetdan olinadi, {{...}} o'rniga Meta qo'yadigan qiymatlar
  await owner.goto("/kabinet/ulanishlar");
  const inputs = await owner.locator("input[readonly]").evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  const site = new URL(inputs.find((v) => v.includes("/shop/"))!).pathname;
  const meta: Record<string, string> = {
    "campaign.name": "Choynak | Yanvar & 1", "ad.name": "Video 1", "adset.name": "Toshkent 25-45",
    "campaign.id": "1201", "adset.id": "1202", "ad.id": "1203",
  };
  const params = inputs.find((v) => v.includes("utm_campaign="))!.replace(/\{\{([a-z.]+)\}\}/g, (_, key: string) => encodeURIComponent(meta[key]));
  expect(params).not.toMatch(/\{\{|undefined/);

  // 1-xaridor: bitta dona, Telegram hali ulanmagan. Lidni kabinetda egasi ham, operator ham ko'radi
  await buy(browser, `${site}?${params}`, 0, 174_000, "Birinchi Xaridor");
  for (const page of [owner, operator]) {
    await page.goto("/kabinet/buyurtmalar");
    await expect(page.getByText("Birinchi Xaridor").first()).toBeVisible();
  }
  expect((await externalCalls(request, "telegram")).filter((c) => JSON.stringify(c.body).includes("Birinchi Xaridor"))).toHaveLength(0);

  // Guruh ulanadi, 2-xaridor: paket. Oxirgi 24 soatdagi ochiq lid ham guruhga keladi
  const code = sql<{ c: string }>(`select telegram_connect_code c from workspaces where id = '${shopId}'`)[0].c;
  exec("update workspaces set telegram_chat_id = null where telegram_chat_id = -7001");
  const linked = await request.post("/api/webhooks/telegram", {
    headers: { "x-telegram-bot-api-secret-token": appEnv.TELEGRAM_WEBHOOK_SECRET },
    data: { update_id: Date.now() * 10, message: { message_id: 1, date: 1, chat: { id: -7001, type: "supergroup" }, from: { id: 7, first_name: "Egasi" }, text: `/start ${code}` } },
  });
  expect(linked.status()).toBe(200);
  expect(sql(`select telegram_chat_id from workspaces where id = '${shopId}'`)).toEqual([{ telegram_chat_id: -7001 }]);
  await buy(browser, `${site}?${params}`, 1, 294_000, "Ikkinchi Xaridor");

  // Sahifa = checkout (buy ichida) = baza = kabinet = Telegram
  const orders = sql<{ id: string; number: number; customer_name: string; subtotal_tiyin: number; delivery_fee_tiyin: number; total_tiyin: number; cod_tiyin: number }>(
    `select id, number, customer_name, subtotal_tiyin, delivery_fee_tiyin, total_tiyin, cod_tiyin from orders where workspace_id = '${shopId}' order by number`,
  );
  await runCron(request, "outbox");
  for (const [i, [subtotal, total]] of [[149_000, 174_000], [269_000, 294_000]].entries()) {
    const order = orders[i];
    expect(order).toMatchObject({ subtotal_tiyin: subtotal * 100, delivery_fee_tiyin: 2_500_000, total_tiyin: total * 100, cod_tiyin: total * 100 });
    await operator.goto(`/kabinet/buyurtmalar/${order.number}`);
    for (const sum of [subtotal, 25_000, total]) await expect(operator.getByText(soum(sum), { exact: true }).first()).toBeVisible();
    await expect
      .poll(async () => (await externalCalls(request, "telegram")).filter((c) => c.body.chat_id === -7001 && String(c.body.text).includes(order.customer_name)).at(-1)?.body.text ?? "")
      .toContain(soum(total));
  }
  expect((await externalCalls(request, "telegram")).filter((c) => c.body.chat_id === -7002)).toHaveLength(0);

  // Yetkazilgach operator ko'rgan summa = yozilgan naqd to'lov
  await operatorAction(operator, "Tasdiqlash");
  await expect(operator.getByRole("button", { name: "Jo'natildi", exact: true })).toBeVisible();
  await operatorAction(operator, "Jo'natildi");
  await operator.getByRole("button", { name: "Yetkazildi", exact: true }).click();
  await expect(operator.getByText(`#${orders[1].number} buyurtma uchun ${soum(294_000)} olindimi?`)).toBeVisible();
  await operator.getByRole("button", { name: "Ha", exact: true }).click();
  await expect.poll(() => sql(`select provider, amount_tiyin from payments where workspace_id = '${shopId}'`)).toEqual([{ provider: "cash", amount_tiyin: 29_400_000 }]);

  // Manba uch kesimda ham havoladagi nom bilan, boshqa do'konga hech narsa chiqmaydi
  for (const [level, name] of [["campaign", "Choynak | Yanvar & 1"], ["adset", "Toshkent 25-45"], ["ad", "Video 1"]]) {
    await owner.goto(`/kabinet/reklama?level=${level}`);
    await expect(owner.getByTestId("ad-report-list").locator("li").filter({ hasText: name })).toContainText(/Lid\w*\s*2/);
  }
  const foreign = await (await login(browser, stranger.owner)).newPage();
  const foreignOperator = await (await login(browser, stranger.operators[0])).newPage();
  for (const page of [foreign, foreignOperator]) {
    for (const path of ["/kabinet/buyurtmalar", `/kabinet/buyurtmalar/${orders[0].number}`]) {
      await page.goto(path);
      await expect(page.getByText(/Birinchi Xaridor|Ikkinchi Xaridor/)).toHaveCount(0);
    }
  }

  // Tayyorlik kartasi: faqat asoschi ongli hal qiladigan Meta bandlari ochiq qoladi
  await admin.goto(`/admin/sellers/${slug}`);
  const checks = await admin.getByTestId("seller-readiness").locator("li").allInnerTexts();
  expect(checks.length).toBeGreaterThan(7);
  const open = checks.filter((line) => !line.includes("✅"));
  for (const line of open) expect(line).toMatch(/Pixel|CAPI/);
});

test("checkout'da qolgan lid: 3 daqiqadan keyin bitta uzatish, erta emas, xaridor keyin ham rasmiylashtira oladi", async ({ browser, request }) => {
  await resetExternal(request);
  const shop = createShop({ chatId: -7003 });
  const buyer = await newBuyer(browser);
  const order = await createLead(buyer, shop);
  const row = () => sql<{ stage: string; delay: number | null }>(
    `select stage, extract(epoch from abandoned_at - created_at)::int delay from orders where id = '${order.orderId}'`)[0];
  const edits = () => sql(`select 1 from outbox where order_id = '${order.orderId}' and dedupe_key like 'tg:edit:abandoned:%'`).length;

  exec(`update orders set created_at = now() - interval '170 seconds' where id = '${order.orderId}'`);
  await runCron(request, "abandon");
  expect(row().stage).toBe("lead_captured");

  exec(`update orders set created_at = now() - interval '181 seconds' where id = '${order.orderId}'`);
  await Promise.all([runCron(request, "abandon"), runCron(request, "abandon")]);
  expect(row().stage).toBe("abandoned");
  expect(row().delay).toBeGreaterThanOrEqual(180);
  expect(row().delay).toBeLessThan(200);
  expect(edits()).toBe(1);
  await expect
    .poll(async () => (await externalCalls(request, "telegram")).filter((c) => c.path === "/editMessageText" && c.body.chat_id === -7003).length)
    .toBeGreaterThan(0);

  await placeCod(buyer, order.orderToken);
  expect(row().stage).toBe("placed");
  await runCron(request, "abandon");
  expect(row().stage).toBe("placed");
  expect(edits()).toBe(1);
});

type Expected = { orderId: string; total: number; delivered: boolean };

/**
 * Har buyurtmani alohida solishtiradi va farqlarni qaytaradi (bo'sh ro'yxat = hammasi to'g'ri). Jami va sonlar
 * yetarli emas: ikki to'lov summasi almashsa yoki to'lov boshqa buyurtmaga yozilsa ular o'zgarmaydi.
 * Kutilgan summa test bergan narx va yetkazishdan hisoblanadi, buyurtmadagi yozuvdan olinmaydi.
 */
function cashProblems(expected: Expected[]): string[] {
  const ids = expected.map((e) => `'${e.orderId}'`).join(",");
  const orders = new Map(sql<{ id: string; total_tiyin: number; cod_tiyin: number; paid_tiyin: number; fulfillment_status: string }>(
    `select id, total_tiyin, cod_tiyin, paid_tiyin, fulfillment_status from orders where id in (${ids})`).map((o) => [o.id, o]));
  const payments = sql<{ order_id: string; provider: string; state: string; amount_tiyin: number }>(
    `select order_id, provider, state, amount_tiyin from payments where order_id in (${ids})`);
  return expected.flatMap(({ orderId, total, delivered }) => {
    const order = orders.get(orderId)!;
    const mine = payments.filter((p) => p.order_id === orderId).map((p) => `${p.provider}:${p.state}:${p.amount_tiyin}`);
    const check = (what: string, actual: unknown, want: unknown) =>
      String(actual) === String(want) ? [] : [`${orderId} ${what}: ${actual} (kutilgan ${want})`];
    return [
      ...check("jami", order.total_tiyin, total),
      // COD = hali undirilmagan qismi (MVP.md, 143): yetkazilgach 0, o'rniga shu summada naqd yozuv
      ...check("COD", order.cod_tiyin, delivered ? 0 : total),
      ...check("yetkazilgan", order.fulfillment_status === "delivered", delivered),
      ...check("to'langan", order.paid_tiyin, delivered ? total : 0),
      ...check("to'lovlar", mine, delivered ? [`cash:paid:${total}`] : []),
    ];
  });
}

test("50 lid: guruh, reklama kesimi, naqd yozuvlar va qayta hisob bir-biriga to'liq mos", async ({ browser }) => {
  test.setTimeout(180_000);
  const shop = createShop({ deliverySoum: 25_000 });
  const ads = [
    { utm: { campaign: "Video" }, fb: { campaignId: "1" } },
    { utm: { campaign: "Rasm" }, fb: { campaignId: "2" } },
    {},
  ];
  type Path = Parameters<typeof advance>[2][];
  const paths: Path[] = [
    ["confirm", "ship", "deliver"], ["confirm", "ship", "return"], ["confirm", "cancel"], ["cancel"], ["confirm", "ship"], ["confirm"], [],
  ];
  const leads: { orderId: string; orderNumber: number; ad: number; path: Path; total: number }[] = [];
  for (let i = 0; i < 50; i += 1) {
    // Sinovda Turnstile yo'q: bitta sahifada soatiga 30 ta tekshiruvsiz lid chegarasi bor, 50 tasi esa bir necha kunlik
    if (i % 25 === 0) exec("delete from rate_limits");
    const buyer = await newBuyer(browser);
    const ad = i % 3;
    const lead = await createLead(buyer, shop, undefined, { ...ads[ad], offerId: shop.offers[i % 2].id });
    const path = paths[i % paths.length];
    const total = (shop.offers[i % 2].soum + 25_000) * 100;
    if (path.length > 0) await placeCod(buyer, lead.orderToken);
    // Kuryer undiradigan summa yetkazishdan oldin
    expect(sql(`select cod_tiyin from orders where id = '${lead.orderId}'`), `${i + 1}-lid`).toEqual([{ cod_tiyin: total }]);
    advance(shop, lead.orderId, ...path);
    leads.push({ ...lead, ad, path, total });
    await buyer.close();
  }
  // 51-lid, darhol yetkazilgan: guruhga ham, uning puliga ham kirmasin
  exec("delete from rate_limits");
  const late = await createLead(await newBuyer(browser), shop);
  advance(shop, late.orderId, "confirm", "ship", "deliver");

  const last = (lead: (typeof leads)[number]) => lead.path.at(-1);
  const n = (test: (lead: (typeof leads)[number]) => boolean) => leads.filter(test).length;
  const ids = leads.map((l) => `'${l.orderId}'`).join(",");
  const expected = (): Expected[] => [
    ...leads.map((l) => ({ orderId: l.orderId, total: l.total, delivered: last(l) === "deliver" })),
    { orderId: late.orderId, total: (shop.offers[0].soum + 25_000) * 100, delivered: true },
  ];
  const cash = () => sql<{ orders: number; rows: number; sum: number }>(
    `select count(distinct order_id)::int orders, count(*)::int rows, coalesce(sum(amount_tiyin), 0)::bigint sum from payments where order_id in (${ids}) and provider = 'cash'`)[0];

  const admin = await (await login(browser, createAdmin(), "admin")).newPage();
  const start = new Date(Date.now() - 1_800_000 + 5 * 3_600_000).toISOString().slice(0, 16);
  const card = admin.getByTestId("pilot-cohort");
  const metric = (key: string) => card.locator(`[data-metric="${key}"] dd`);
  const numbers = async () => (await card.getByRole("link", { name: /^#\d+$/ }).allInnerTexts()).map((t) => Number(t.slice(1))).sort((a, b) => a - b);
  const check = async (metrics: Record<string, number>) => {
    await admin.goto(`/admin/pilot?seller=${shop.slug}&funnel=${shop.slug}&start=${start}&spend=1000000`);
    await expect(card.getByText("50/50 lid, guruh to'ldi.")).toBeVisible();
    for (const [key, value] of Object.entries(metrics)) await expect(metric(key), key).toHaveText(String(value));
    await card.locator("summary").click();
    expect(await numbers()).toEqual(leads.map((l) => l.orderNumber).sort((a, b) => a - b));
    // Har buyurtma alohida, keyin jami = hisobotdagi yetkazilgan summa
    expect(cashProblems(expected())).toEqual([]);
    const paid = cash();
    expect(paid).toMatchObject({ orders: metrics.delivered, rows: metrics.delivered });
    await expect(metric("deliveredAmount")).toHaveText(soum(Number(paid.sum) / 100));
  };

  const delivered = n((l) => last(l) === "deliver");
  const returned = n((l) => last(l) === "return");
  const cancelled = n((l) => last(l) === "cancel");
  await check({
    delivered, returned, cancelled,
    shipped: n((l) => last(l) === "ship"),
    everConfirmed: n((l) => l.path.includes("confirm")),
    cancelledAfterConfirm: n((l) => l.path.length === 2 && last(l) === "cancel"),
    confirmed: n((l) => l.path.includes("confirm") && last(l) !== "cancel"),
    open: 50 - delivered - returned - cancelled,
  });

  // Tekshiruvning o'zi ishlaydimi: bazada ataylab buzilgan to'lovni jami va sonlar ko'rmaydi, buyurtma kesimi ko'radi
  const done = leads.filter((l) => last(l) === "deliver");
  const a = done[0];
  const b = done.find((l) => l.total !== a.total)!;
  const open = leads.find((l) => last(l) === "ship")!;
  const payment = (orderId: string) => sql<{ id: string }>(`select id from payments where order_id = '${orderId}'`)[0].id;
  const [payA, payB] = [payment(a.orderId), payment(b.orderId)];
  const clean = cash();
  const broken = (statement: string, undo: string, affected: string[], sameTotals: boolean) => {
    exec(statement);
    try {
      const problems = cashProblems(expected());
      expect(new Set(problems.map((line) => line.split(" ")[0]))).toEqual(new Set(affected));
      if (sameTotals) expect(cash()).toEqual(clean);
    } finally {
      exec(undo);
    }
    expect(cashProblems(expected())).toEqual([]);
  };
  const amounts = (x: number, y: number) =>
    `update payments set amount_tiyin = case id when '${payA}' then ${x} else ${y} end where id in ('${payA}', '${payB}')`;
  broken(amounts(b.total, a.total), amounts(a.total, b.total), [a.orderId, b.orderId], true);
  const move = (to: string) => `update payments set order_id = '${to}' where id = '${payA}'`;
  broken(move(open.orderId), move(a.orderId), [a.orderId, open.orderId], true);
  // Ikkita to'lov bitta buyurtmada, ikkinchisida hech narsa
  broken(move(b.orderId), move(a.orderId), [a.orderId, b.orderId], false);

  // Reklama kesimi: har qator haqiqatga, yig'indisi jamiga teng (51-lid belgisiz qatorda)
  const owner = await (await login(browser, shop.owner)).newPage();
  await owner.setViewportSize({ width: 1280, height: 900 });
  await owner.goto("/kabinet/reklama");
  const cells = async (row: Locator) => (await row.locator("td").allInnerTexts()).slice(1, 6).map((text) => parseInt(text, 10));
  const table = owner.getByTestId("ad-report");
  const truth = (ad: number, extra = 0) => [
    n((l) => l.ad === ad) + extra,
    n((l) => l.ad === ad && l.path.includes("confirm") && last(l) !== "cancel") + extra,
    n((l) => l.ad === ad && last(l) === "deliver") + extra,
    n((l) => l.ad === ad && last(l) === "return"),
    n((l) => l.ad === ad && last(l) === "cancel"),
  ];
  const rows = [truth(0), truth(1), truth(2, 1)];
  expect(await cells(table.locator("tbody tr").filter({ hasText: "Video" }))).toEqual(rows[0]);
  expect(await cells(table.locator("tbody tr").filter({ hasText: "Rasm" }))).toEqual(rows[1]);
  expect(await cells(table.locator("tbody tr").last())).toEqual(rows[2]);
  expect(await cells(table.locator("tfoot tr"))).toEqual(rows[0].map((_, i) => rows[0][i] + rows[1][i] + rows[2][i]));

  // Ochiqlar yopildi: o'sha 50 ta buyurtma qayta hisoblanadi
  for (const lead of leads) {
    const rest: Path = last(lead) === "ship" ? ["deliver"] : last(lead) === "confirm" ? ["ship", "return"] : !last(lead) ? ["cancel"] : [];
    advance(shop, lead.orderId, ...rest);
    lead.path = [...lead.path, ...rest];
  }
  await check({
    open: 0,
    delivered: n((l) => last(l) === "deliver"),
    returned: n((l) => last(l) === "return"),
    cancelled: n((l) => last(l) === "cancel"),
  });
});
