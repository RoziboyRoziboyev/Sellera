import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/admin", () => ({
  adminDb: vi.fn(),
}));

import { POST as cronPost } from "@/app/api/cron/[job]/route";
import { adminDb } from "@/lib/db/admin";
import {
  computeSellerReadiness,
  type ReadinessInput,
} from "@/lib/admin/readiness-shared";
import { handleTelegramOutbox, type OutboxRow } from "@/lib/outbox/handlers/telegram";
import { formatUzDay, renderDailyDigest, renderOpsDigest } from "@/lib/telegram/digest";

const NOW = Date.parse("2026-12-16T05:03:00.000Z");
const DAY = 86_400_000;

function row(payload: Record<string, unknown>): OutboxRow {
  return {
    id: 1,
    workspace_id: "ws-1",
    topic: "telegram.send",
    order_id: null,
    payload,
    dedupe_key: "digest:ws-1:2026-12-15",
    status: "processing",
    attempts: 0,
    next_attempt_at: new Date(NOW).toISOString(),
    locked_until: null,
    last_error: null,
    created_at: new Date(NOW).toISOString(),
  };
}

const fullDigest = {
  kind: "daily_digest",
  date: "2026-12-14",
  leads: 12,
  cod: 5,
  online: 1,
  shipped: 4,
  delivered: 3,
  returned: 1,
  vykup: { delivered: 9, returned: 3, rate: 0.75 },
  stale_confirmed: [1021, 1024],
  stale_confirmed_more: 0,
  stale_shipped: [1009],
  stale_shipped_more: 0,
};

describe("M18 renderDailyDigest", () => {
  it("renders the full digest in the TZ shape", () => {
    expect(renderDailyDigest(fullDigest)).toBe(
      [
        "📊 Kecha (14-dekabr): lid 12 · COD 5 · onlayn/predoplata 1",
        "🚚 Jo'natildi 4 · ✅ Yetkazildi 3 · ↩️ Qaytdi 1",
        "Vykup (30 kun): 75% (yetkazildi 9 / qaytdi 3)",
        "",
        "⏳ Tasdiqlangan, lekin 24 soatdan beri jo'natilmagan: #1021, #1024",
        "⏳ Jo'natilgan, 7 kundan beri yakunlanmagan: #1009",
        "Har biri uchun buyurtma xabarida tugmani bosing.",
      ].join("\n"),
    );
  });

  it("shows 'no data' vykup and omits the stale block when empty", () => {
    const text = renderDailyDigest({
      ...fullDigest,
      vykup: { delivered: 0, returned: 0, rate: null },
      stale_confirmed: [],
      stale_shipped: [],
    });
    expect(text).toContain("Vykup (30 kun): hali ma'lumot yo'q");
    expect(text).not.toContain("⏳");
    expect(text).not.toContain("tugmani");
  });

  it("only stale orders, with 'va yana N ta'", () => {
    const text = renderDailyDigest({
      kind: "daily_digest",
      date: "2026-12-14",
      leads: 0,
      cod: 0,
      online: 0,
      shipped: 0,
      delivered: 0,
      returned: 0,
      vykup: { delivered: 0, returned: 0 },
      stale_confirmed: Array.from({ length: 20 }, (_, i) => 1000 + i),
      stale_confirmed_more: 1,
      stale_shipped: [],
      stale_shipped_more: 0,
    });
    expect(text).toContain("#1019 va yana 1 ta");
    expect(text).not.toContain("7 kundan");
  });

  it("never contains phone-like digits from payload extras", () => {
    const text = renderDailyDigest({ ...fullDigest, customer_phone: "998901234567" });
    expect(text).not.toContain("998901234567");
  });

  it("formats dates in Uzbek", () => {
    expect(formatUzDay("2026-01-05")).toBe("5-yanvar");
    expect(formatUzDay(null)).toBe("?");
  });
});

describe("M18 renderOpsDigest", () => {
  it("one line per seller with red warnings", () => {
    const text = renderOpsDigest(
      {
        kind: "ops_digest",
        date: "2026-12-14",
        rows: [
          {
            slug: "test-mahsulot",
            leads: 3,
            tg_lost: 0,
            stale: 2,
            tg_connected: true,
            currency: "USD",
            has_usd_rate: true,
            usd_rate_set_at: new Date(NOW - 9 * DAY).toISOString(),
          },
          { slug: "namuna", leads: 0, tg_lost: 0, stale: 0, tg_connected: false, currency: "UZS" },
          {
            slug: "eski",
            leads: 1,
            tg_lost: 1,
            stale: 0,
            tg_connected: true,
            currency: "USD",
            has_usd_rate: true,
            usd_rate_set_at: null,
          },
        ],
      },
      NOW,
    );
    expect(text.split("\n")).toEqual([
      "🗓 Sellera — kecha (14-dekabr)",
      "test-mahsulot: lid 3 · yo'qolgan 0 · osilgan 2 · ⚠️ USD kursi 9 kun eski",
      "namuna: lid 0 · yo'qolgan 0 · osilgan 0 · ⚠️ Telegram ulanmagan",
      "eski: lid 1 · yo'qolgan 1 · osilgan 0 · ⚠️ USD kursi sanasi noma'lum",
    ]);
  });
});

describe("M18 handler", () => {
  it("daily_digest: skipped immediately when the group is not connected (no waiting)", async () => {
    const sendMessage = vi.fn();
    const res = await handleTelegramOutbox(row(fullDigest), {
      store: {
        getWorkspaceChatId: async () => null,
        getOrderBundle: async () => null,
        lockCardSend: async () => async () => undefined,
        setTelegramMessageId: async () => {},
      },
      telegram: { sendMessage } as never,
    });
    expect(res).toEqual({ outcome: "done", note: "skipped" });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("daily_digest goes to the seller group, ops_digest to the ops group, without buttons", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ messageId: 1 });
    const store = {
      getWorkspaceChatId: async () => -1001,
      getOpsChatId: async () => -1999,
      getOrderBundle: async () => null,
      lockCardSend: async () => async () => undefined,
      setTelegramMessageId: async () => {},
    };
    await handleTelegramOutbox(row(fullDigest), { store, telegram: { sendMessage } as never });
    await handleTelegramOutbox(
      row({ kind: "ops_digest", date: "2026-12-14", rows: [] }),
      { store, telegram: { sendMessage } as never, now: () => NOW },
    );
    expect(sendMessage.mock.calls[0][0]).toMatchObject({ chatId: -1001, parseMode: "HTML" });
    expect(sendMessage.mock.calls[0][0].replyMarkup).toBeUndefined();
    expect(sendMessage.mock.calls[1][0]).toMatchObject({ chatId: -1999 });
  });
});

describe("M18 /api/cron/daily-digest", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("calls enqueue_daily_digests and returns enqueued", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret-value-123456");
    const rpc = vi.fn().mockResolvedValue({ data: 3, error: null });
    vi.mocked(adminDb).mockReturnValue({ rpc } as never);

    const res = await cronPost(
      new Request("http://localhost/api/cron/daily-digest", {
        method: "POST",
        headers: { authorization: "Bearer cron-secret-value-123456" },
      }),
      { params: Promise.resolve({ job: "daily-digest" }) },
    );
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("enqueue_daily_digests");
    await expect(res.json()).resolves.toMatchObject({ ok: true, data: { job: "daily-digest", enqueued: 3 } });
  });
});

const readyInput: ReadinessInput = {
  activeFunnels: 1,
  sellerInfoMissing: 0,
  telegramConnected: true,
  telegramDelivered7d: 4,
  lostLeads7d: 0,
  hasPixel: true,
  hasCapi: true,
  currency: "USD",
  usdRateUzs: 12850,
  usdRateSetAt: new Date(NOW - 7 * DAY).toISOString(),
  members: 1,
  deliveredLeads: 2,
  staleOrders: 0,
};

describe("M18 computeSellerReadiness", () => {
  it("all green => ready with 11 checks", () => {
    const r = computeSellerReadiness(readyInput, NOW);
    expect(r.checks).toHaveLength(11);
    expect(r.ready).toBe(true);
    expect(r.problems).toBe(0);
  });

  it("USD rate: 7 days ok, 8 days warn, no date warn, no rate fail", () => {
    const status = (input: Partial<ReadinessInput>) =>
      computeSellerReadiness({ ...readyInput, ...input }, NOW).checks.find((c) => c.id === "usdRate")?.status;
    expect(status({})).toBe("ok");
    expect(status({ usdRateSetAt: new Date(NOW - 8 * DAY).toISOString() })).toBe("warn");
    expect(status({ usdRateSetAt: null })).toBe("warn");
    expect(status({ usdRateUzs: null })).toBe("fail");
  });

  it("UZS => no USD row (10 checks)", () => {
    const r = computeSellerReadiness({ ...readyInput, currency: "UZS" }, NOW);
    expect(r.checks.map((c) => c.id)).not.toContain("usdRate");
    expect(r.checks).toHaveLength(10);
  });

  it("rekvizitsiz faol voronka => fail; faol voronka yo'q bo'lsa qator chiqmaydi", () => {
    const find = (input: Partial<ReadinessInput>) =>
      computeSellerReadiness({ ...readyInput, ...input }, NOW).checks.find((c) => c.id === "sellerInfo");
    expect(find({ sellerInfoMissing: 1 })).toMatchObject({ status: "fail", params: { n: 1 } });
    expect(find({ activeFunnels: 0 })).toBeUndefined();
  });

  it("thresholds per row", () => {
    const r = computeSellerReadiness(
      {
        ...readyInput,
        activeFunnels: 0,
        telegramConnected: false,
        telegramDelivered7d: 0,
        lostLeads7d: 2,
        hasPixel: false,
        hasCapi: false,
        members: 0,
        deliveredLeads: 0,
        staleOrders: 3,
      },
      NOW,
    );
    const byId = Object.fromEntries(r.checks.map((c) => [c.id, c.status]));
    expect(byId).toMatchObject({
      funnelActive: "fail",
      telegramConnected: "warn",
      telegramDelivered: "warn",
      lostLeads: "fail",
      pixel: "warn",
      capi: "warn",
      cabinet: "warn",
      testLead: "warn",
      staleOrders: "warn",
    });
    expect(r.problems).toBe(9);
    expect(r.ready).toBe(false);
  });
});
