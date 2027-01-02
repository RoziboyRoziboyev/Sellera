import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/admin", () => ({
  adminDb: vi.fn(),
}));

import { POST as cronPost } from "@/app/api/cron/[job]/route";
import { TelegramApiError, type TelegramClient } from "@/lib/integrations/telegram";
import { handleTelegramOutbox, SUPPORTED_OUTBOX_TOPICS, type OutboxRow } from "@/lib/outbox/handlers/telegram";
import { runOrderOutboxFastPath, runOutboxWorker, type OutboxWorkerStore } from "@/lib/outbox/worker";

describe("runOutboxWorker & /api/cron/[job]", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("claims only supported Telegram topics and completes batch cleanly", async () => {
    const claimedBatches: OutboxRow[][] = [
      [
        {
          id: 10,
          workspace_id: "22222222-2222-4222-8222-222222222222",
          topic: "telegram.send",
          order_id: "11111111-1111-4111-8111-111111111111",
          payload: { order_id: "11111111-1111-4111-8111-111111111111" },
          dedupe_key: "tg:new:11111111-1111-4111-8111-111111111111",
          status: "processing",
          attempts: 0,
          next_attempt_at: "2026-12-06T09:35:00.000Z",
          locked_until: null,
          last_error: null,
          created_at: "2026-12-06T09:35:00.000Z",
        },
      ],
      [],
    ];

    const claim = vi.fn().mockImplementation(async () => claimedBatches.shift() ?? []);
    const complete = vi.fn().mockResolvedValue(undefined);
    const fail = vi.fn().mockResolvedValue({ status: "pending" });

    const store: OutboxWorkerStore = {
      claim,
      complete,
      fail,
      findPendingIdsForOrder: vi.fn().mockResolvedValue([]),
      getOrderBundle: vi.fn().mockResolvedValue({
        workspace: { id: "22222222-2222-4222-8222-222222222222", telegramChatId: -100123 },
        order: {
          id: "11111111-1111-4111-8111-111111111111",
          workspaceId: "22222222-2222-4222-8222-222222222222",
          number: 1042,
          stage: "lead_captured",
          paymentStatus: "unpaid",
          fulfillmentStatus: "new",
          paymentMethod: null,
          totalTiyin: "19900000",
          paidTiyin: "0",
          prepayTiyin: "0",
          discountTiyin: "0",
          customerName: "Alisher",
          customerPhone: "998901234567",
          region: null,
          district: null,
          address: null,
          customerComment: null,
          utmSource: null,
          utmMedium: null,
          utmCampaign: null,
          utmContent: null,
          utmTerm: null,
          telegramMessageId: null,
          createdAt: "2026-12-06T09:35:00.000Z",
        },
        productTitle: "Ultra Watch 9",
        offerTitle: null,
        auditEvents: [],
        sendOutboxStatus: "processing",
      }),
      lockCardSend: async () => async () => undefined,
      setTelegramMessageId: vi.fn().mockResolvedValue(undefined),
    };

    const telegram = {
      sendMessage: vi.fn().mockResolvedValue({ messageId: 888 }),
      editMessageText: vi.fn(),
      answerCallbackQuery: vi.fn(),
    };

    const stats = await runOutboxWorker({ store, telegram });

    expect(claim).toHaveBeenCalledWith(
      [...SUPPORTED_OUTBOX_TOPICS],
      20,
      60,
      null,
    );
    expect(SUPPORTED_OUTBOX_TOPICS).toContain("capi.send");
    expect(SUPPORTED_OUTBOX_TOPICS).not.toContain("crm.upsert");
    expect(complete).toHaveBeenCalledWith(10, null);
    expect(stats.claimed).toBe(1);
    expect(stats.done).toBe(1);
    expect(stats.retried).toBe(0);
    expect(stats.dead).toBe(0);
  });

  describe("umumiy vaqt chegarasi (M69 audit)", () => {
    const T0 = Date.parse("2027-01-02T09:00:00Z");
    const HOUR = 3_600_000;

    /** Soxta soat: Telegram osilgan, har baza amali `dbMs` oladi. `outbox_fail` qoidalari 0005 dagidek. */
    function slowWorld(rows: { topic: string; ageMs?: number; attempts?: number }[], dbMs: number, claimMs = dbMs) {
      let ms = T0;
      const starts: { topic: string; at: number }[] = [];
      const db = rows.map((r, i) => ({
        id: i + 1, workspace_id: `w${i}`, topic: r.topic, order_id: `o${i}`, payload: {}, dedupe_key: null, status: "pending",
        attempts: r.attempts ?? 0, next_attempt_at: "", locked_until: null as string | null, last_error: null,
        created_at: new Date(T0 - (r.ageMs ?? 0)).toISOString(), due: T0,
      }));
      const hang = (topic: string) => vi.fn(async ({ timeoutMs = 15_000 }: { timeoutMs?: number }) => {
        starts.push({ topic, at: ms - T0 });
        ms += timeoutMs;
        throw new TelegramApiError("transient", 502, "timeout");
      });
      const sendMessage = hang("send");
      const store = {
        findPendingIdsForOrder: async () => db.map((r) => r.id),
        claim: async (_topics: string[], limit: number) => {
          ms += claimMs;
          const free = db.filter((r) => (r.status === "pending" && r.due <= ms) || (r.status === "processing" && Date.parse(r.locked_until!) < ms));
          return free.slice(0, limit).map((r) => {
            Object.assign(r, { status: "processing", locked_until: new Date(ms + 60_000).toISOString() });
            return { ...r };
          });
        },
        complete: vi.fn(),
        fail: vi.fn<OutboxWorkerStore["fail"]>(async (id, _error, opts) => {
          ms += dbMs;
          const r = db.find((x) => x.id === id)!;
          const count = opts?.countAttempt !== false;
          const expired = !count && ms - Date.parse(r.created_at) >= 24 * HOUR;
          if (count) r.attempts += 1;
          r.status = opts?.forceDead || expired || r.attempts >= 8 ? "dead" : "pending";
          r.due = ms + (opts?.retryAfterSec ?? 60) * 1000;
          return { status: r.status };
        }),
        lockCardSend: async () => async () => undefined, setTelegramMessageId: vi.fn(),
        getOrderBundle: async (id: string, orderId: string) => {
          ms += dbMs;
          return {
            workspace: { id, telegramChatId: -1 }, productTitle: "P", offerTitle: null, auditEvents: [], sendOutboxStatus: "done",
            order: { id: orderId, number: 1, stage: "placed", paymentStatus: "cod", fulfillmentStatus: "new", statusVersion: 1,
              totalTiyin: "100", paidTiyin: "0", prepayTiyin: "0", discountTiyin: "0", customerName: "A", customerPhone: "998901234567",
              telegramMessageId: db.find((r) => r.order_id === orderId)!.topic === "telegram.edit" ? 5 : null, createdAt: "2027-01-02T08:59:00Z" },
          };
        },
      } as unknown as OutboxWorkerStore;
      const telegram = { sendMessage, editMessageText: hang("edit"), answerCallbackQuery: vi.fn() } as unknown as TelegramClient;
      return { db, store, telegram, starts, sendMessage, now: () => ms, elapsed: () => ms - T0, wait: (by: number) => void (ms += by) };
    }
    const cron = (w: ReturnType<typeof slowWorld>) =>
      runOutboxWorker({ store: w.store, telegram: w.telegram, now: w.now, runCrm: false, runPochta: false, runAgent: false });

    beforeEach(() => void vi.stubEnv("TELEGRAM_BOT_TOKEN", "test"));

    for (const topic of ["telegram.edit", "telegram.send"]) {
      for (const dbMs of [0, 300, 400, 1_000]) {
        it(`20 ta ${topic}, Telegram osilgan, har baza amali ${dbMs} ms: cron 55 soniyada tugaydi`, async () => {
          const w = slowWorld(Array.from({ length: 20 }, () => ({ topic })), dbMs);
          const stats = await cron(w);
          expect(w.elapsed()).toBeLessThanOrEqual(55_000);
          expect(stats).toMatchObject({ dead: 0, done: 0 });
          // Urinish faqat to'liq 15 soniya kutilgan so'rovga sanaladi
          const attempts = w.db.reduce((sum, r) => sum + r.attempts, 0);
          expect(attempts).toBeGreaterThan(0);
          expect(attempts).toBeLessThanOrEqual(w.starts.length);
          // Hech biri yo'qolmadi: qulf tugagach hammasini yana olsa bo'ladi
          w.wait(61_000);
          expect(await w.store.claim([], 20, 60)).toHaveLength(20);
          expect(w.db.reduce((sum, r) => sum + r.attempts, 0)).toBe(attempts);
        });

        it(`fast path: 10 ta ${topic}, baza ${dbMs} ms: 45 soniyada, qulfdan oldin tugaydi`, async () => {
          const w = slowWorld(Array.from({ length: 10 }, () => ({ topic })), dbMs);
          await runOrderOutboxFastPath("o0", { store: w.store, telegram: w.telegram, now: w.now });
          expect(w.elapsed()).toBeLessThanOrEqual(45_000);
          expect(w.db.filter((r) => r.status === "dead")).toHaveLength(0);
          w.wait(61_000);
          expect(await w.store.claim([], 20, 60)).toHaveLength(10);
        });
      }
    }

    it("pochta navbatini keyinga surish ham sekin bazada chegaradan chiqmaydi", async () => {
      const w = slowWorld(Array.from({ length: 10 }, () => ({ topic: "pochta.create" })), 1_000);
      const claim = w.store.claim;
      // Telegram qismi 47-soniyada tugadi, pochta qatorlari 49-soniyada olindi: so'rov boshlashga vaqt yo'q
      w.store.claim = async (topics, ...rest) => {
        if (topics.includes("telegram.send")) return w.wait(47_000), [];
        w.wait(1_000);
        return claim(topics, ...rest);
      };
      const stats = await runOutboxWorker({ store: w.store, telegram: w.telegram, now: w.now, runCrm: false, runAgent: false });
      expect(w.elapsed()).toBeLessThanOrEqual(55_000);
      expect(stats).toMatchObject({ claimed: 10, retried: 10, dead: 0 });
      expect(w.db.every((r) => r.attempts === 0)).toBe(true);
      w.wait(61_000);
      expect(await claim([], 20, 60)).toHaveLength(10);
    });

    it("25 soatlik telegram.send, attempts=7, 9 soniya qolgan: Telegram chaqirilmaydi, o'lmaydi, urinish oshmaydi", async () => {
      // Handler darajasida: aynan 9 soniya
      const exact = slowWorld([{ topic: "telegram.send", ageMs: 25 * HOUR, attempts: 7 }], 0);
      const [row] = await exact.store.claim([], 1, 60);
      expect(await handleTelegramOutbox(row, { store: exact.store, telegram: exact.telegram, now: exact.now, deadlineMs: exact.now() + 9_000 }))
        .toMatchObject({ outcome: "retry", leaveLocked: true });

      // Butun ishchi: qator sekin claim'dan keyin olindi
      for (const claimMs of [41_000, 46_000]) {
        const w = slowWorld([{ topic: "telegram.send", ageMs: 25 * HOUR, attempts: 7 }], 0, claimMs);
        expect(await cron(w)).toMatchObject({ dead: 0 });
        expect(w.sendMessage).not.toHaveBeenCalled();
        expect(w.db[0]).toMatchObject({ status: "processing", attempts: 7 });
        w.wait(61_000);
        expect(await w.store.claim([], 1, 60)).toMatchObject([{ id: 1, attempts: 7 }]);
      }
    });
  });

  it("bitta buzuq qator boshqa do'konlar navbatini to'xtatmaydi va urinishi sanaladi", async () => {
    const row = (id: number, workspaceId: string): OutboxRow => ({
      id,
      workspace_id: workspaceId,
      topic: "telegram.send",
      order_id: `order-${id}`,
      payload: {},
      dedupe_key: `k${id}`,
      status: "processing",
      attempts: 0,
      next_attempt_at: "2026-12-06T09:35:00.000Z",
      locked_until: null,
      last_error: null,
      created_at: "2026-12-06T09:35:00.000Z",
    });
    const batches = [[row(1, "buzuq"), row(2, "sog'lom")], []];
    const complete = vi.fn().mockResolvedValue(undefined);
    const fail = vi.fn().mockResolvedValue({ status: "pending" });
    const claim = vi.fn().mockImplementation(async () => batches.shift() ?? []);
    const store = {
      claim,
      complete,
      fail,
      findPendingIdsForOrder: vi.fn(),
      lockCardSend: async () => async () => undefined,
      setTelegramMessageId: vi.fn(),
      getOrderBundle: vi.fn().mockImplementation(async (workspaceId: string) => {
        if (workspaceId === "buzuq") throw new Error("orders select xatosi");
        return { workspace: { id: workspaceId, telegramChatId: null }, order: {} };
      }),
    } as unknown as OutboxWorkerStore;

    const stats = await runOutboxWorker({ store });
    expect(fail).toHaveBeenCalledWith(1, "internal_error", { countAttempt: true });
    expect(complete).toHaveBeenCalledWith(2, "no_chat");
    expect(stats).toMatchObject({ claimed: 2, done: 1, retried: 1 });
    // CRM va boshqa navbatlar ham ishlagan
    expect(claim.mock.calls.length).toBeGreaterThan(2);
  });

  it("enforces CRON_SECRET and 404 on unknown cron jobs", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-value-123456");

    const unauthRes = await cronPost(
      new Request("http://localhost/api/cron/outbox", {
        method: "POST",
        headers: { authorization: "Bearer wrong-secret" },
      }),
      { params: Promise.resolve({ job: "outbox" }) },
    );
    expect(unauthRes.status).toBe(401);

    const notFoundRes = await cronPost(
      new Request("http://localhost/api/cron/unknown-job", {
        method: "POST",
        headers: { authorization: "Bearer cron-secret-value-123456" },
      }),
      { params: Promise.resolve({ job: "unknown-job" }) },
    );
    expect(notFoundRes.status).toBe(404);
  });
});
