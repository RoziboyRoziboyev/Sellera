import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  formatCrmMoney,
  isBlockedIp,
  sendCrmWebhookRequest,
  signCrmWebhookPayload,
  validateCrmWebhookUrl,
} from "@/lib/integrations/crm-webhook";
import {
  disconnectCrmWebhook,
  rotateCrmWebhookSecret,
  saveCrmWebhookUrl,
} from "@/lib/integrations/crm-webhook-service";
import { handleCrmOutbox, type CrmHandlerStore } from "@/lib/outbox/handlers/crm";
import { runOutboxWorker, type OutboxWorkerStore } from "@/lib/outbox/worker";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const ORDER_ID = "33333333-3333-4333-8333-333333333333";

describe("M29 PR-B: CRM webhook SSRF, signature, service & worker", () => {
  it("validates URLs strictly and rejects all private/reserved IPs", () => {
    expect(validateCrmWebhookUrl("http://crm.example.com/hook").ok).toBe(false);
    expect(validateCrmWebhookUrl("https://crm.example.com:8443/hook").ok).toBe(false);
    expect(validateCrmWebhookUrl("https://user:pass@crm.example.com/hook").ok).toBe(false);
    expect(validateCrmWebhookUrl("https://localhost/hook").ok).toBe(false);
    expect(validateCrmWebhookUrl("https://sub.localhost/hook").ok).toBe(false);
    expect(validateCrmWebhookUrl("https://crm.example.com./hook").ok).toBe(false);
    expect(validateCrmWebhookUrl("https://1.1.1.1/hook").ok).toBe(false);
    expect(validateCrmWebhookUrl("https://[::1]/hook").ok).toBe(false);
    expect(validateCrmWebhookUrl(`https://crm.example.com/${"a".repeat(500)}`).ok).toBe(false);
    expect(validateCrmWebhookUrl("https://crm.example.com/hook").ok).toBe(true);

    const blocked = [
      "0.0.0.1",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.0.0.1",
      "192.168.1.1",
      "198.18.0.1",
      "224.0.0.1",
      "240.0.0.1",
      "::1",
      "64:ff9b::1",
      "2002::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:0001",
    ];
    for (const ip of blocked) {
      expect(isBlockedIp(ip)).toBe(true);
    }
    expect(isBlockedIp("93.184.216.34")).toBe(false);
    expect(isBlockedIp("2606:2800:220:1::248")).toBe(false);
  });

  it("pins verified IP via lookup (supporting all:true), preserves servername, and does not follow redirects", async () => {
    let capturedOptions: Record<string, unknown> | null = null;
    let lookupAllResult: unknown = null;

    const requestImpl = ((options: Record<string, unknown>, cb: (res: unknown) => void) => {
      capturedOptions = options;
      const lookupFn = options.lookup as (
        h: string,
        opts: { all?: boolean },
        fn: (err: null, res: unknown) => void,
      ) => void;
      lookupFn(String(options.hostname), { all: true }, (_e, res) => {
        lookupAllResult = res;
      });

      const req = new EventEmitter() as EventEmitter & {
        write: (c: string) => void;
        end: () => void;
        destroy: () => void;
      };
      req.write = () => {};
      req.destroy = () => {};
      req.end = () => {
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          destroy: () => void;
        };
        res.statusCode = 302;
        res.destroy = () => {};
        cb(res);
        res.emit("end");
      };
      return req;
    }) as never;

    const res = await sendCrmWebhookRequest({
      url: "https://crm.example.com/hook",
      body: '{"ok":true}',
      eventId: "123",
      timestampSec: 1700000000,
      secret: "sec-1",
      lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      requestImpl,
    });

    expect(res.statusCode).toBe(302);
    expect(capturedOptions).toMatchObject({
      hostname: "crm.example.com",
      servername: "crm.example.com",
      rejectUnauthorized: true,
    });
    expect(lookupAllResult).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("computes deterministic HMAC-SHA256 signature and formats money as string", () => {
    expect(
      signCrmWebhookPayload("my-secret", 1700000000, '{"event":"test"}'),
    ).toBe("v1=8b615c0c143f75759fc329969af72f4c0ff117b794eb6cc196d3407ec9843e8f");
    expect(formatCrmMoney(39800000n)).toBe("398000.00");
    expect(formatCrmMoney("0")).toBe("0.00");
  });

  it("connect -> disconnect preserves secret_id -> reconnect uses app_update_secret with new secret & preserves connected_at on URL edit", async () => {
    let row: {
      id: string;
      status: string;
      config: Record<string, unknown>;
      secret_id: string | null;
      last_error: string | null;
    } | null = null;
    const getRow = () => row;
    const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];

    const db = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        if (fn === "app_create_secret") return { data: "vault-1", error: null };
        if (fn === "app_update_secret") return { data: null, error: null };
        return { data: null, error: null };
      }),
      from(table: string) {
        if (table === "integrations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: row, error: null }),
                }),
              }),
            }),
            insert: async (payload: Record<string, unknown>) => {
              row = {
                id: "int-crm-1",
                status: String(payload.status),
                config: payload.config as Record<string, unknown>,
                secret_id: String(payload.secret_id),
                last_error: null,
              };
              return { error: null };
            },
            update: (payload: Record<string, unknown>) => ({
              eq: () => ({
                eq: async () => {
                  if (row) {
                    row = {
                      ...row,
                      ...(payload.status !== undefined ? { status: String(payload.status) } : {}),
                      ...(payload.config !== undefined
                        ? { config: payload.config as Record<string, unknown> }
                        : {}),
                      ...(payload.secret_id !== undefined
                        ? { secret_id: String(payload.secret_id) }
                        : {}),
                    };
                  }
                  return { error: null };
                },
              }),
            }),
          };
        }
        if (table === "admin_audit_log") {
          return { insert: async () => ({ error: null }) };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

    // 1. Connect
    const c1 = await saveCrmWebhookUrl(db as never, "seller:s@shop.uz", {
      workspaceId: WS_A,
      url: "https://crm.example.com/v1",
      nowIso: "2026-12-22T10:00:00.000Z",
      lookupImpl: publicLookup,
    });
    expect(c1.ok).toBe(true);
    if (!c1.ok) return;
    expect(c1.secretOnce).toBeTruthy();
    expect(c1.connectedAt).toBe("2026-12-22T10:00:00.000Z");

    // 2. Edit URL -> connected_at unchanged, secretOnce null
    const c2 = await saveCrmWebhookUrl(db as never, "seller:s@shop.uz", {
      workspaceId: WS_A,
      url: "https://crm.example.com/v2",
      nowIso: "2026-12-22T10:10:00.000Z",
      lookupImpl: publicLookup,
    });
    expect(c2).toMatchObject({
      ok: true,
      url: "https://crm.example.com/v2",
      secretOnce: null,
      connectedAt: "2026-12-22T10:00:00.000Z",
    });

    // 3. Rotate secret -> connected_at unchanged
    const rot = await rotateCrmWebhookSecret(db as never, "seller:s@shop.uz", WS_A);
    expect(rot.ok).toBe(true);
    expect(getRow()?.config.connected_at).toBe("2026-12-22T10:00:00.000Z");

    // 4. Disconnect -> status='disabled', url removed, secret_id kept
    await disconnectCrmWebhook(db as never, "seller:s@shop.uz", WS_A);
    expect(getRow()?.status).toBe("disabled");
    expect(getRow()?.config.url).toBeUndefined();
    expect(getRow()?.secret_id).toBe("vault-1");

    // 5. Reconnect -> app_update_secret with NEW secret & new connected_at
    const c3 = await saveCrmWebhookUrl(db as never, "seller:s@shop.uz", {
      workspaceId: WS_A,
      url: "https://crm.example.com/v3",
      nowIso: "2026-12-22T11:00:00.000Z",
      lookupImpl: publicLookup,
    });
    expect(c3.ok).toBe(true);
    if (!c3.ok) return;
    expect(c3.secretOnce).toBeTruthy();
    expect(c3.secretOnce).not.toBe(c1.secretOnce);
    expect(c3.connectedAt).toBe("2026-12-22T11:00:00.000Z");
    expect(rpcCalls.filter((c) => c.fn === "app_create_secret")).toHaveLength(1);
    expect(rpcCalls.filter((c) => c.fn === "app_update_secret")).toHaveLength(2);
  });

  it("handles error->connected transition, before_connected_at skip, erased skip, and worker budget/countAttempt:false", async () => {
    const stateUpdates: { status: string; lastError: string | null }[] = [];
    const sentBodies: Record<string, unknown>[] = [];

    function makeReq(statusCode: number) {
      return ((_opts: unknown, cb: (res: unknown) => void) => {
        const req = new EventEmitter() as EventEmitter & {
          write: (c: string) => void;
          end: () => void;
          destroy: () => void;
        };
        req.write = (c) => {
          sentBodies.push(JSON.parse(c));
        };
        req.destroy = () => {};
        req.end = () => {
          const res = new EventEmitter() as EventEmitter & {
            statusCode: number;
            destroy: () => void;
          };
          res.statusCode = statusCode;
          res.destroy = () => {};
          cb(res);
          res.emit("end");
        };
        return req;
      }) as never;
    }

    const baseBundle = {
      id: ORDER_ID,
      workspaceId: WS_A,
      number: 1001,
      createdAt: "2026-12-22T10:05:00Z",
      updatedAt: "2026-12-22T10:06:00Z",
      stage: "placed",
      paymentStatus: "unpaid",
      fulfillmentStatus: "new",
      paymentMethod: "cod",
      cancelReason: null,
      productName: "Soat",
      offerTitle: "2+1",
      quantity: 3,
      totalTiyin: "39800000",
      paidTiyin: "0",
      customerName: "Ali",
      customerPhone: "998901234567",
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      address: null,
      comment: null,
      utmSource: "facebook",
      utmCampaign: "camp",
      utmContent: "ad1",
      fbCampaignId: "1",
      fbAdsetId: "2",
      fbAdId: "3",
    };

    const crmStore: CrmHandlerStore = {
      getCrmIntegration: async () => ({
        status: "error",
        url: "https://crm.example.com/hook",
        connectedAt: "2026-12-22T10:00:00Z",
        secret: "sec-1",
        lastError: "HTTP 500",
      }),
      getCrmOrderBundle: async () => baseBundle,
      markCrmIntegrationState: async (_ws, status, lastError) => {
        stateUpdates.push({ status, lastError });
      },
    };

    // 1. status='error' sends and returns to 'connected' on 200
    const crmRow = {
      id: 10,
      workspace_id: WS_A,
      topic: "crm.upsert",
      order_id: ORDER_ID,
      payload: {},
      dedupe_key: "crm:1",
      status: "pending",
      attempts: 0,
      next_attempt_at: "2026-12-22T10:05:00Z",
      locked_until: null,
      last_error: null,
      created_at: "2026-12-22T10:05:00Z",
    } as const;
    const dispatch = (bundle: typeof baseBundle) => handleCrmOutbox(crmRow, {
      store: { ...crmStore, getCrmOrderBundle: async () => bundle },
      lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      requestImpl: makeReq(200),
    });
    for (const other of [{ workspaceId: WS_B }, { id: WS_B }]) {
      expect(await dispatch({ ...baseBundle, ...other })).toMatchObject({
        outcome: "retry", forceDead: true, error: "crm_order_mismatch",
      });
    }
    expect(sentBodies).toHaveLength(0);
    expect(stateUpdates).toHaveLength(0);
    const r1 = await dispatch(baseBundle);
    expect(r1.outcome).toBe("done");
    expect(stateUpdates).toEqual([{ status: "connected", lastError: null }]);
    expect(sentBodies[0]?.event).toBe("order.created");

    expect(sentBodies[0]?.order).toMatchObject({ cod_uzs: "398000.00" });
    for (const [fulfillmentStatus, paymentStatus, paidTiyin, expected] of [
      ["cancelled", "unpaid", "0", "0.00"],
      ["returned", "partially_paid", "1000000", "0.00"],
      ["shipped", "partially_paid", "1000000", "388000.00"],
      ["delivered", "paid", "39800000", "0.00"],
      ["cancelled", "refunded", "0", "0.00"],
    ]) {
      const index = sentBodies.length;
      await dispatch({ ...baseBundle, fulfillmentStatus, paymentStatus, paidTiyin });
      expect(sentBodies[index]?.order).toMatchObject({
        fulfillment_status: fulfillmentStatus, total_uzs: "398000.00", cod_uzs: expected,
      });
    }

    // 2. Worker: Telegram finishes before CRM; failed workspace defers 2nd row with countAttempt:false
    let nowMs = 1_000_000;
    const completed: number[] = [];
    const failed: { id: number; opts?: unknown }[] = [];
    let claimStep = 0;

    const workerStore: OutboxWorkerStore = {
      claim: async (topics) => {
        claimStep += 1;
        if (topics.includes("telegram.send")) {
          if (claimStep === 1) {
            return [
              {
                id: 1,
                workspace_id: WS_A,
                topic: "telegram.send",
                order_id: null,
                payload: { kind: "test" },
                dedupe_key: "tg:1",
                status: "pending",
                attempts: 0,
                next_attempt_at: "2026-12-22T10:00:00Z",
                locked_until: null,
                last_error: null,
                created_at: "2026-12-22T10:00:00Z",
              },
            ];
          }
          return [];
        }
        return [
          {
            id: 2,
            workspace_id: WS_B,
            topic: "crm.update",
            order_id: null,
            payload: { kind: "test" },
            dedupe_key: "crm:2",
            status: "pending",
            attempts: 0,
            next_attempt_at: "2026-12-22T10:00:00Z",
            locked_until: null,
            last_error: null,
            created_at: "2026-12-22T10:00:00Z",
          },
          {
            id: 3,
            workspace_id: WS_B,
            topic: "crm.update",
            order_id: null,
            payload: { kind: "test" },
            dedupe_key: "crm:3",
            status: "pending",
            attempts: 0,
            next_attempt_at: "2026-12-22T10:00:00Z",
            locked_until: null,
            last_error: null,
            created_at: "2026-12-22T10:00:00Z",
          },
        ];
      },
      complete: async (id) => {
        completed.push(id);
      },
      fail: async (id, _err, opts) => {
        failed.push({ id, opts });
        return { status: "pending" };
      },
      findPendingIdsForOrder: async () => [],
      getWorkspaceChatId: async () => -1001,
      getOpsChatId: async () => null,
      getOrderBundle: async () => null,
      lockCardSend: async () => async () => undefined,
      setTelegramMessageId: async () => {},
    };

    await runOutboxWorker({
      store: workerStore,
      now: () => nowMs,
      telegram: {
        sendMessage: async () => {
          nowMs += 100;
          return { messageId: 42 };
        },
        editMessageText: async () => ({ edited: true, notModified: false }),
        answerCallbackQuery: async () => {},
      },
      crmDeps: {
        store: {
          ...crmStore,
          getCrmIntegration: async () => ({
            status: "connected",
            url: "https://crm.example.com/hook",
            connectedAt: "2026-12-22T10:00:00Z",
            secret: "sec-1",
            lastError: null,
          }),
        },
        lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
        requestImpl: makeReq(503),
      },
    });

    expect(completed).toEqual([1]);
    // 3-qatorga navbat kelmadi: bazaga yozilmaydi, yakunlanmaydi, 60 soniyalik qulfi bilan qoladi (M79)
    expect(failed.map((f) => f.id)).toEqual([2]);
  });
});
