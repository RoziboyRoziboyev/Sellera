import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/admin", () => ({
  adminDb: vi.fn(),
}));

import { POST as cronPost } from "@/app/api/cron/[job]/route";
import { TelegramApiError, type TelegramClient } from "@/lib/integrations/telegram";
import { SUPPORTED_OUTBOX_TOPICS, type OutboxRow } from "@/lib/outbox/handlers/telegram";
import { runOutboxWorker, type OutboxWorkerStore } from "@/lib/outbox/worker";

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

  it("Telegram butunlay sekin bo'lsa ham ishchi 60 soniyalik chegaraga yetmay to'xtaydi, qolganlari navbatga qaytadi", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "test");
    for (const topic of ["telegram.edit", "telegram.send"] as const) {
      const T0 = Date.parse("2027-01-02T09:00:00Z");
      let ms = T0;
      const now = () => ms;
      const starts: number[] = [];
      // Javob hech qachon kelmaydi: har so'rov o'z kutish vaqtini to'liq yeydi
      const hang = vi.fn(async ({ timeoutMs = 15_000 }: { timeoutMs?: number }) => {
        starts.push(ms - T0);
        ms += timeoutMs;
        throw new TelegramApiError("transient", 502, "timeout");
      });
      const rows = Array.from({ length: 8 }, (_, i) => ({
        id: i + 1, workspace_id: `w${i}`, topic, order_id: `o${i}`, payload: {}, dedupe_key: null, status: "processing",
        attempts: 0, next_attempt_at: "", locked_until: null, last_error: null, created_at: new Date(T0).toISOString(),
      }));
      const batches = [rows, []];
      const fail = vi.fn<OutboxWorkerStore["fail"]>(async () => ({ status: "pending" }));
      const store = {
        claim: async () => batches.shift() ?? [], complete: vi.fn(), fail, findPendingIdsForOrder: async () => [],
        lockCardSend: async () => async () => undefined, setTelegramMessageId: vi.fn(),
        getOrderBundle: async (id: string, orderId: string) => ({
          workspace: { id, telegramChatId: -1 }, productTitle: "P", offerTitle: null, auditEvents: [], sendOutboxStatus: "done",
          order: { id: orderId, number: 1, stage: "placed", paymentStatus: "cod", fulfillmentStatus: "new", statusVersion: 1,
            totalTiyin: "100", paidTiyin: "0", prepayTiyin: "0", discountTiyin: "0", customerName: "A", customerPhone: "998901234567",
            telegramMessageId: topic === "telegram.edit" ? 5 : null, createdAt: "2027-01-02T08:59:00Z" },
        }),
      } as unknown as OutboxWorkerStore;
      const telegram = { sendMessage: hang, editMessageText: hang, answerCallbackQuery: vi.fn() } as unknown as TelegramClient;

      const stats = await runOutboxWorker({ store, telegram, now, runCrm: false, runPochta: false, runAgent: false });

      expect(ms - T0, topic).toBeLessThanOrEqual(55_000);
      // Yangi xabar 40-soniyadan keyin boshlanmaydi: to'liq 15 soniya kutolmaydi
      expect(starts, topic).toEqual(topic === "telegram.edit" ? [0, 15_000, 30_000, 45_000] : [0, 15_000, 30_000]);
      // Hech bir qator yo'qolmadi va o'lmadi; urinish faqat to'liq kutganlarga sanaldi
      expect(fail.mock.calls.map(([id]) => id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(fail.mock.calls.map(([, , opts]) => opts?.countAttempt)).toEqual([true, true, true, false, false, false, false, false]);
      expect(stats).toMatchObject({ done: 0, retried: 8, dead: 0 });
    }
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
