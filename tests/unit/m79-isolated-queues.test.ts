import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry/capture", () => ({ captureServerException: vi.fn() }));

import { TelegramApiError, type TelegramClient } from "@/lib/integrations/telegram";
import type { AgentHandlerStore } from "@/lib/outbox/handlers/agent";
import type { CapiHandlerStore } from "@/lib/outbox/handlers/capi";
import type { CrmHandlerStore } from "@/lib/outbox/handlers/crm";
import type { PochtaHandlerStore } from "@/lib/outbox/handlers/pochta";
import type { OutboxRow } from "@/lib/outbox/handlers/telegram";
import { runOutboxWorker, type OutboxWorkerStore } from "@/lib/outbox/worker";

// Pochta, GAPI va CRM navbati (M79, M80). Soxta soat, `outbox_claim` va `outbox_fail` qoidalari 0005 dagidek.

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const T0 = Date.parse("2027-01-02T07:00:00Z");
const HOUR = 3_600_000;
const TOPIC = { pochta: "pochta.create", agent: "agent.call", crm: "crm.upsert" } as const;
type Service = keyof typeof TOPIC;
const SERVICES = Object.keys(TOPIC) as Service[];
type Reply = "ok" | "hang" | 429 | 500;

interface Row extends OutboxRow { due: number }

function world(seed: { topic: string; shop?: string; ageMs?: number; attempts?: number }[], opts: { dbMs?: number; reply?: (service: string, shop: string) => Reply } = {}) {
  let dbMs = opts.dbMs ?? 0;
  const reply = opts.reply ?? (() => "ok" as const);
  let ms = T0;
  const db: Row[] = seed.map((r, i) => ({
    id: i + 1, workspace_id: r.shop ?? "a", topic: r.topic, order_id: `${r.shop ?? "a"}-${i + 1}`,
    payload: { shipment_id: `${r.shop ?? "a"}-${i + 1}`, call_id: `${r.shop ?? "a"}-${i + 1}`, event_name: "Purchase" },
    dedupe_key: null, status: "pending", attempts: r.attempts ?? 0, next_attempt_at: "", locked_until: null, last_error: null,
    created_at: new Date(T0 - (r.ageMs ?? 0)).toISOString(), due: T0,
  }));
  /** Tashqi xizmatga haqiqatan ketgan, natija yaratadigan so'rovlar. */
  const sent: string[] = [];
  const marked: string[] = [];
  /** Xizmatda natija yaratadigan so'rovlar (POST), pochtadagi qidiruv alohida. */
  const requests: { service: string; at: number }[] = [];
  let searches = 0;
  const lists: string[][] = [];
  const due = (r: Row) => (r.status === "pending" && r.due <= ms) || (r.status === "processing" && Date.parse(r.locked_until!) < ms);
  const op = async <T>(value: T): Promise<T> => ((ms += dbMs), value);
  const store = {
    findPendingIdsForOrder: async () => [],
    listDueInRounds: async (topics: string[]) => {
      ms += dbMs;
      lists.push(topics);
      return db.filter((r) => topics.includes(r.topic) && due(r)).map((r) => r.id);
    },
    claim: async (topics: string[], limit: number, _lockSec: number, ids: number[] | null = null) => {
      ms += dbMs;
      const wanted = ids && new Set(ids);
      return db
        .filter((r) => topics.includes(r.topic) && due(r) && (!wanted || wanted.has(r.id)))
        .slice(0, limit)
        .map((r) => ({ ...Object.assign(r, { status: "processing", locked_until: new Date(ms + 60_000).toISOString() }) }));
    },
    complete: async (id: number) => void (await op(Object.assign(db.find((r) => r.id === id)!, { status: "done" }))),
    fail: vi.fn<OutboxWorkerStore["fail"]>(async (id, error, o) => {
      ms += dbMs;
      const r = db.find((x) => x.id === id)!;
      const count = o?.countAttempt !== false;
      const expired = !count && ms - Date.parse(r.created_at) >= 24 * HOUR;
      if (count) r.attempts += 1;
      r.last_error = error;
      r.status = o?.forceDead || expired || r.attempts >= 8 ? "dead" : "pending";
      r.due = ms + (o?.retryAfterSec ?? 60) * 1000;
      return { status: r.status };
    }),
    lockCardSend: async () => async () => undefined,
    setTelegramMessageId: async () => undefined,
    getOrderBundle: (id: string, orderId: string) => op({
      workspace: { id, telegramChatId: -1 }, productTitle: "P", offerTitle: null, auditEvents: [], sendOutboxStatus: "done",
      order: { id: orderId, number: 1, stage: "placed", paymentStatus: "cod", fulfillmentStatus: "new", statusVersion: 1, totalTiyin: "100",
        paidTiyin: "0", prepayTiyin: "0", discountTiyin: "0", customerName: "A", customerPhone: "998901234567", telegramMessageId: 5,
        createdAt: "2027-01-02T06:59:00Z" },
    }),
  } as unknown as OutboxWorkerStore;

  /** Tashqi javob: osilsa o'z kutish vaqtini to'liq yeydi. */
  const external = (service: string, shop: string, timeoutMs: number, search = false): number => {
    if (search) searches += 1;
    else requests.push({ service, at: ms - T0 });
    const r = reply(service, shop);
    ms += r === "hang" ? timeoutMs : 100;
    return r === "hang" ? 0 : r === "ok" ? 200 : r;
  };
  const shopOf = (id: string) => id.split("-")[0];
  const respond = (status: number, body: unknown) => new Response(JSON.stringify(status < 300 ? body : { error: "x" }), { status });
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const service = url.includes("gapi") ? "agent" : "pochta";
    const key = headers["Idempotency-Key"] ?? "";
    const shop = service === "agent" ? headers.Authorization.slice("Bearer ".length) : headers["X-Api-Key"];
    // Pochta qatorining 6 soniyasi bazaga ham ketadi, GAPI so'rovi har doim 6 soniya kutadi
    const status = external(service, shop, service === "agent" ? 6_000 : Math.max(0, 6_000 - 2 * dbMs), init.method === "GET");
    if (!status) throw new Error("timeout");
    if (init.method === "GET") return respond(status, { shipments: [] });
    if (status < 300) sent.push(`${service}:${key.replace(/:1$/, "")}`);
    return respond(status, service === "agent"
      ? { id: `call-${key}`, status: "created" }
      : { shipment: { tracking: `T-${key}`, external_ref: key, status: "created", is_test: false, cod_amount: 1_000 } });
  }) as unknown as typeof fetch;

  const shipState = new Map<string, string>();
  const pochtaStore = {
    getPochtaIntegration: (shop: string) => op({ status: "connected", keyVersion: "1", apiKey: shop }),
    getShipmentForHandler: (shop: string, id: string) => op({
      id, workspaceId: shop, orderId: id, seq: 1, attemptNo: 1, externalRef: "REF001", tracking: null, state: shipState.get(id) ?? "creating",
      pochtaStatus: null, districtId: 1, weightG: 1, codTiyin: "100000", isTest: false, orderStage: "placed", orderFulfillmentStatus: "confirmed",
      orderCustomerName: "A", orderCustomerPhone: "998901234567", orderAddress: "x", orderComment: null, productName: "P", offerTitle: null,
    }),
    completeCreate: (p: { shipmentId: string }) => op(Boolean(shipState.set(p.shipmentId, "active"))),
    failShipment: (_w: string, id: string, code: string) => op(Boolean(shipState.set(id, "failed") && marked.push(`pochta:${id}:${code}`))),
  } as unknown as PochtaHandlerStore;
  const callState = new Map<string, string>();
  const agentStore = {
    beginAgentCall: (id: string) => op({ action: callState.has(id) ? "already_dialed" : "dial", retryAfterSec: 0, workspaceId: shopOf(id), orderId: id, kind: "cod", attempt: 1, testPhone: null }),
    getAgentIntegration: (shop: string) => op({ status: "connected", token: shop, lineId: "l", agentId: "g", workspaceName: shop, funnelContent: null }),
    getOrderForCall: (_w: string, id: string) => op({ id, customerName: "A", customerPhone: "998901234567", region: null, district: null, codTiyin: "100000", subtotalTiyin: "100000", leadDeliveryFeeTiyin: "0", productName: "P", funnelContent: null }),
    recordCallState: (p: { callId: string; state: string; errorCode?: string }) =>
      op(p.state === "dialing" ? callState.set(p.callId, "dialing") : marked.push(`agent:${p.callId}:${p.state}`)),
  } as unknown as AgentHandlerStore;
  const crmStore = {
    getCrmIntegration: (shop: string) => op({ status: "connected", url: `https://${shop}.example.com/`, connectedAt: null, secret: "s", lastError: null }),
    getCrmOrderBundle: (workspaceId: string, id: string) => op({
      id, workspaceId, number: 1, createdAt: "", updatedAt: "", stage: "placed", paymentStatus: "unpaid", fulfillmentStatus: "new", paymentMethod: "cod",
      cancelReason: null, productName: "P", offerTitle: null, quantity: 1, totalTiyin: "100", paidTiyin: "0", customerName: "A", customerPhone: "998901234567",
      region: null, district: null, address: null, comment: null, utmSource: null, utmCampaign: null, utmContent: null, fbCampaignId: null, fbAdsetId: null, fbAdId: null,
    }),
    markCrmIntegrationState: () => op(undefined),
  } as unknown as CrmHandlerStore;
  const requestImpl = ((options: { hostname: string }, onResponse: (res: unknown) => void) => {
    const req = Object.assign(new EventEmitter(), {
      write: (body: string) => void (req.body = body),
      destroy: () => undefined,
      body: "",
      end: () => {
        const status = external("crm", shopOf(options.hostname.replace(".", "-")), 5_000);
        if (!status) return void req.emit("error", new Error("timeout"));
        if (status < 300) sent.push(`crm:${(JSON.parse(req.body) as { order: { id: string } }).order.id}`);
        const res = Object.assign(new EventEmitter(), { statusCode: status, destroy: () => undefined });
        onResponse(res);
        res.emit("end");
      },
    });
    return req;
  }) as never;
  const capiStore = {
    getExistingCapiEvent: () => op(null),
    getCapiOrderBundle: (id: string, orderId: string) => op({
      workspace: { id, metaPixelId: "1" },
      integration: { config: { currency: "UZS" }, accessToken: "t" },
      order: { id: orderId, workspaceId: id, customerId: "c", productId: "p", paymentStatus: "paid", subtotalTiyin: "100", prepayTiyin: "0", paidTiyin: "100",
        totalTiyin: "100", customerName: "A", customerPhone: "998901234567", clientIp: null, clientUserAgent: null, landingUrl: null, fbclid: null, fbc: null,
        fbp: null, createdAt: "2027-01-02T06:59:00Z" },
    }),
    upsertCapiEvent: () => op(undefined),
  } as unknown as CapiHandlerStore;
  // Meta so'rovi haqiqiy kod orqali ketadi: qancha kutishini `AbortSignal.timeout` dan bilamiz
  let metaTimeoutMs = 0;
  vi.spyOn(AbortSignal, "timeout").mockImplementation((limit) => ((metaTimeoutMs = limit), new AbortController().signal));
  vi.stubGlobal("fetch", async () => {
    const status = external("meta", "", metaTimeoutMs);
    if (!status) throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    return respond(status, { events_received: 1, fbtrace_id: "x" });
  });
  const telegram = {
    editMessageText: async ({ timeoutMs = 15_000 }: { timeoutMs?: number }) => {
      if (!external("telegram", "", timeoutMs)) throw new TelegramApiError("transient", 502, "timeout");
      return { edited: true, notModified: false };
    },
  } as unknown as TelegramClient;

  return {
    db, sent, marked, requests, store, wait: (by: number) => void (ms += by), searches: () => searches, fastDb: () => void (dbMs = 0),
    /** `startAtMs`: ishchi boshqa navbatlarga shuncha vaqt sarflab bo'lgan. */
    async cron(startAtMs = 0) {
      const startedAt = ms;
      const claim = store.claim;
      let first = startAtMs > 0;
      const stats = await runOutboxWorker({
        store: { ...store, claim: async (topics, ...rest) => {
          if (first && topics.includes("telegram.send")) return (first = false), (ms += startAtMs), [];
          return claim(topics, ...rest);
        } } as OutboxWorkerStore,
        telegram, now: () => ms, capiStore,
        pochtaDeps: { store: pochtaStore, fetchImpl },
        agentDeps: { store: agentStore, fetchImpl },
        crmDeps: { store: crmStore, requestImpl, lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }] },
      });
      return { stats, elapsed: ms - startedAt };
    },
  };
}

describe("M79: pochta, GAPI va CRM navbati", () => {
  for (const service of SERVICES) {
    const topic = TOPIC[service];
    describe(service, () => {
      for (const attempts of [0, 7]) {
        for (const ageMs of [24 * HOUR - 5 * 60_000, 24 * HOUR - 1, 25 * HOUR]) {
          it(`attempts=${attempts}, yoshi ${(ageMs / HOUR).toFixed(2)} soat, sekin baza, vaqt yetmadi: o'lmaydi, urinish oshmaydi, so'rov ketmaydi`, async () => {
            let late = 0;
            for (let startAt = 38_000; startAt <= 50_000; startAt += 250) {
              const w = world([{ topic, ageMs, attempts }], { dbMs: 1_000 });
              const { elapsed } = await w.cron(startAt);
              const at = `boshlanish ${startAt} ms`;
              expect(w.db[0].attempts, at).toBe(attempts);
              expect(w.db[0].status, at).not.toBe("dead");
              expect(w.marked, at).toEqual([]);
              expect(elapsed, at).toBeLessThanOrEqual(55_000);
              if (w.sent.length > 0) continue;
              expect(w.requests, at).toEqual([]);
              if (w.db[0].status === "processing") late += 1;

              // Qulf tugagach boshqa ishchi oladi: bitta muvaffaqiyatli amal
              w.fastDb();
              w.wait(61_000);
              await w.cron();
              expect(w.sent, at).toEqual([`${service}:a-1`]);
              expect(w.db[0], at).toMatchObject({ status: "done", attempts });
            }
            // Olinib, vaqt yetmagani uchun boshlanmagan holat haqiqatan uchradi
            expect(late).toBeGreaterThan(0);
          });
        }
      }

      it("bir do'kondagi xato: shu do'konning eski qatori navbatda qoladi, ikkinchi do'konniki ketadi", async () => {
        const old = { topic, ageMs: 25 * HOUR, attempts: 2 };
        const w = world([{ ...old, shop: "bad" }, { ...old, shop: "bad" }, { ...old, shop: "good" }], { reply: (_s, shop) => (shop === "bad" ? 500 : "ok") });
        const { stats } = await w.cron();
        expect(w.sent).toEqual([`${service}:good-3`]);
        expect(w.db[2].status).toBe("done");
        // Birinchisi haqiqatan rad etildi, ikkinchisiga navbat ham kelmadi
        expect(w.db[0]).toMatchObject({ status: "pending", attempts: 3 });
        expect(w.db[1].attempts).toBe(2);
        expect(w.db[1].status).not.toBe("dead");
        expect(stats.dead).toBe(0);
        expect(w.marked).toEqual([]);
      });

      it("429 haqiqiy rad: eski qatorda ham darhol o'lmaydi, urinish sanaladi va oxiri bor", async () => {
        const w = world([{ topic, ageMs: 25 * HOUR, attempts: 0 }], { reply: () => 429 });
        for (let i = 1; i <= 20 && w.db[0].status !== "dead"; i += 1) {
          await w.cron();
          w.wait(3_601_000);
          if (i === 1) expect(w.db[0]).toMatchObject({ status: "pending", attempts: 1 });
        }
        expect(w.db[0].status).toBe("dead");
        expect(w.db[0].attempts).toBe(service === "crm" ? 8 : 5);
        expect(w.sent).toEqual([]);
      });

      it("ikki parallel ishchi: bitta amal", async () => {
        const w = world([{ topic, ageMs: 25 * HOUR, attempts: 7 }]);
        await Promise.all([w.cron(), w.cron()]);
        expect(w.sent).toEqual([`${service}:a-1`]);
        expect(w.db[0]).toMatchObject({ status: "done", attempts: 7 });
      });
    });
  }

  it("pochta: baza sekin bo'lib so'rovga vaqt qolmasa 500 ms'lik POST ketmaydi va urinish sanalmaydi", async () => {
    const w = world([{ topic: "pochta.create", ageMs: 25 * HOUR, attempts: 4 }], { dbMs: 2_000 });
    await w.cron();
    expect(w.requests).toEqual([]);
    expect(w.searches()).toBe(0);
    expect(w.db[0]).toMatchObject({ attempts: 4 });
    expect(w.db[0].status).not.toBe("dead");
    expect(w.marked).toEqual([]);
  });

  it("pochta: qidiruvdan keyingi qayta o'qish vaqtni yesa POST boshlanmaydi", async () => {
    const w = world([{ topic: "pochta.create" }], { dbMs: 1_400 });
    await w.cron();
    expect(w.searches()).toBe(1);
    expect(w.requests).toEqual([]);
    expect(w.db[0]).toMatchObject({ status: "pending", attempts: 0 });
    w.fastDb();
    w.wait(61_000);
    await w.cron();
    expect(w.sent).toEqual(["pochta:a-1"]);
  });
});

describe("M80: aralash navbat, ikki do'kon", () => {
  const mixed = [
    ...Array.from({ length: 20 }, (_, i) => ({ topic: "telegram.edit", shop: i % 2 ? "b" : "a" })),
    ...["capi.send", "pochta.create", "agent.call", "crm.upsert"].flatMap((topic) =>
      ["a", "b", "a", "b"].map((shop, i) => ({ topic, shop, ageMs: i < 2 ? 25 * HOUR : 0, attempts: i < 2 ? 7 : 0 }))),
  ];
  for (const dbMs of [300, 400, 1_000]) {
    for (const hung of [["telegram"], ["pochta"], ["agent"], ["crm"], ["pochta", "agent", "crm"], ["telegram", "pochta", "agent", "crm"]]) {
      it(`baza ${dbMs} ms, osilgan: ${hung.join(", ")}`, async () => {
        const w = world(mixed, { dbMs, reply: (service) => (hung.includes(service) ? "hang" : "ok") });
        const before = w.db.map((r) => r.attempts);
        const { elapsed } = await w.cron();
        expect(elapsed).toBeLessThanOrEqual(55_000);
        // Urinish faqat osilgan xizmatga haqiqatan ketgan qatorda oshadi
        for (const [i, r] of w.db.entries()) {
          const service = r.topic.split(".")[0];
          expect(r.attempts - before[i], `${r.topic} ${r.id}`).toBeLessThanOrEqual(hung.includes(service) ? 1 : 0);
          if (!hung.includes(service) && r.topic !== "capi.send") expect(r.status, `${r.topic} ${r.id}`).not.toBe("dead");
        }
      });
    }
  }

  it("Telegram ikki soat osilib tursa ham pochta, GAPI va CRM navbati birinchi daqiqada ketadi", async () => {
    const w = world([...Array.from({ length: 20 }, () => ({ topic: "telegram.edit" })), ...SERVICES.map((s) => ({ topic: TOPIC[s] }))], {
      dbMs: 400, reply: (service) => (service === "telegram" ? "hang" : "ok"),
    });
    const { elapsed } = await w.cron();
    expect(elapsed).toBeLessThanOrEqual(55_000);
    expect(w.sent).toEqual(["pochta:a-21", "agent:a-22", "crm:a-23"]);
    // Telegram'ga faqat ikki marta urinildi, qolgan kartalarning urinishi oshmadi
    expect(w.requests.filter((r) => r.service === "telegram")).toHaveLength(2);
    expect(w.db.filter((r) => r.attempts > 0)).toHaveLength(2);
  });

  it("Meta osilsa keyingi Telegram kartalari va boshqa navbatlar kutib qolmaydi", async () => {
    const w = world([...Array.from({ length: 8 }, () => ({ topic: "capi.send" })), ...Array.from({ length: 6 }, () => ({ topic: "telegram.edit" })), { topic: "crm.upsert" }], {
      reply: (service) => (service === "meta" ? "hang" : "ok"),
    });
    await w.cron();
    expect(w.requests.filter((r) => r.service === "meta")).toHaveLength(1);
    expect(w.db.filter((r) => r.topic === "telegram.edit").every((r) => r.status === "done")).toBe(true);
    expect(w.sent).toEqual(["crm:a-15"]);
  });

  describe("katta navbat ostida sog'lom xizmatlar (ikkinchi audit)", () => {
    const others = SERVICES.map((s) => ({ topic: TOPIC[s] }));
    const many = (topic: string, n = 1_200) => Array.from({ length: n }, () => ({ topic }));
    const sentAll = (w: ReturnType<typeof world>) => new Set(w.sent.map((s) => s.split(":")[0]));
    const locked = (w: ReturnType<typeof world>, topic: string) => w.db.filter((r) => r.topic === topic && r.status === "processing").length;

    for (const dbMs of [30, 300, 400]) {
      it(`1 200 karta, Telegram osilgan, baza ${dbMs} ms: qolgani qulflanmaydi, uch xizmat ham ketadi`, async () => {
        const w = world([...many("telegram.edit"), ...others], { dbMs, reply: (s) => (s === "telegram" ? "hang" : "ok") });
        const { elapsed, stats } = await w.cron();
        expect(w.requests.filter((r) => r.service === "telegram")).toHaveLength(2);
        expect(sentAll(w)).toEqual(new Set(SERVICES));
        expect(locked(w, "telegram.edit")).toBeLessThanOrEqual(20); // faqat birinchi to'plam
        expect(stats.claimed).toBeLessThanOrEqual(20 + others.length);
        expect(elapsed).toBeLessThanOrEqual(55_000);
      });

      it(`1 200 Meta hodisasi, Meta osilgan, baza ${dbMs} ms: kartalar va uch xizmat ketadi`, async () => {
        const w = world([...many("capi.send"), ...many("telegram.edit", 3), ...others], { dbMs, reply: (s) => (s === "meta" ? "hang" : "ok") });
        const { elapsed } = await w.cron();
        expect(w.requests.filter((r) => r.service === "meta")).toHaveLength(1);
        expect(w.db.filter((r) => r.topic === "telegram.edit").every((r) => r.status === "done")).toBe(true);
        expect(sentAll(w)).toEqual(new Set(SERVICES));
        expect(locked(w, "capi.send")).toBeLessThanOrEqual(20);
        expect(elapsed).toBeLessThanOrEqual(55_000);
      });

      it(`1 200 karta va 1 200 Meta hodisasi, ikkalasi osilgan, baza ${dbMs} ms: uch xizmat ketadi`, async () => {
        for (const order of [["telegram.edit", "capi.send"], ["capi.send", "telegram.edit"]]) {
          const w = world([...order.flatMap((topic) => many(topic)), ...others], { dbMs, reply: (s) => (s === "meta" || s === "telegram" ? "hang" : "ok") });
          const { elapsed } = await w.cron();
          expect(sentAll(w), order.join()).toEqual(new Set(SERVICES));
          expect(elapsed).toBeLessThanOrEqual(55_000);
        }
      });

      it(`1 200 karta, hammasi sog'lom, baza ${dbMs} ms: uch xizmat navbat tugashini kutmaydi`, async () => {
        const w = world([...many("telegram.edit"), ...others], { dbMs });
        const { elapsed } = await w.cron();
        expect(sentAll(w)).toEqual(new Set(SERVICES));
        expect(w.db.filter((r) => r.topic === "telegram.edit" && r.status === "done").length).toBeGreaterThan(10);
        expect(elapsed).toBeLessThanOrEqual(55_000);
      });

      it(`Telegram va pochta osilgan, baza ${dbMs} ms: GAPI va CRM ketadi`, async () => {
        const w = world([...many("telegram.edit"), ...["a", "b", "c"].map((shop) => ({ topic: "pochta.create", shop })), ...others.slice(1)], {
          dbMs, reply: (s) => (s === "telegram" || s === "pochta" ? "hang" : "ok"),
        });
        const { elapsed } = await w.cron();
        expect(sentAll(w)).toEqual(new Set(["agent", "crm"]));
        expect(elapsed).toBeLessThanOrEqual(55_000);
      });
    }

    it("Telegram osilganda sog'lom Meta hodisalari ketaveradi", async () => {
      const w = world([...many("telegram.edit"), ...many("capi.send", 5)], { dbMs: 300, reply: (s) => (s === "telegram" ? "hang" : "ok") });
      await w.cron();
      expect(w.requests.filter((r) => r.service === "meta")).toHaveLength(5);
    });

    it("boshqa navbat bo'sh bo'lsa Telegram navbatiga to'liq vaqt beriladi", async () => {
      const w = world(many("telegram.edit"), { dbMs: 30 });
      const { elapsed } = await w.cron();
      expect(elapsed).toBeGreaterThan(44_000);
    });
  });

  it("bitta sekin javobdan keyin muvaffaqiyat kelsa navbat to'xtamaydi, tez xato ham to'xtatmaydi", async () => {
    let call = 0;
    const slowOnce = world(Array.from({ length: 5 }, () => ({ topic: "telegram.edit" })), { reply: () => ((call += 1) === 1 || call === 3 ? "hang" : "ok") });
    await slowOnce.cron();
    expect(slowOnce.db.filter((r) => r.status === "done")).toHaveLength(3);
    expect(slowOnce.requests).toHaveLength(5);
  });

  it("xizmatlar tiklangach hamma yangi qator bir martadan ketadi", async () => {
    let down = true;
    const fresh = mixed.filter((r) => r.topic !== "capi.send").map((r) => ({ ...r, attempts: 0 }));
    const w = world(fresh, { dbMs: 400, reply: () => (down ? "hang" : "ok") });
    await w.cron();
    down = false;
    for (let i = 0; i < 12; i += 1) {
      w.wait(61_000);
      expect((await w.cron()).elapsed).toBeLessThanOrEqual(55_000);
    }
    expect(w.db.filter((r) => r.status !== "done")).toEqual([]);
    expect(new Set(w.sent).size).toBe(w.sent.length);
    expect(w.sent).toHaveLength(12);
  });
});
