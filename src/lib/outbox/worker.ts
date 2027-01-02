import { workspaceRounds } from "@/lib/outbox/workspace-rounds";
import { loadAgentCallView } from "@/lib/agent/call-view";
import { after } from "next/server";
import { adminDb } from "@/lib/db/admin";
import { META_CAPI_TIMEOUT_MS } from "@/lib/integrations/meta-capi";
import { captureServerException } from "@/lib/sentry/capture";
import {
  isE2EFixturesEnabled,
  processE2EFixtureTelegramFastPath,
} from "@/lib/funnel/fixtures";
import type { TelegramClient } from "@/lib/integrations/telegram";
import { getCustomerHistorySafe } from "@/lib/orders/history";
import type {
  FulfillmentStatus,
  OrderStage,
  PaymentStatus,
} from "@/lib/orders/transitions";
import {
  AGENT_CALL_MAX_ATTEMPTS,
  createSupabaseAgentStore,
  handleAgentOutbox,
  markAgentRowDead,
  SUPPORTED_AGENT_OUTBOX_TOPICS,
  type AgentHandlerDeps,
} from "@/lib/outbox/handlers/agent";
import {
  createSupabaseCapiStore,
  handleCapiOutbox,
  type CapiHandlerStore,
} from "@/lib/outbox/handlers/capi";
import {
  CRM_OUTBOX_TOPICS,
  createSupabaseCrmStore,
  handleCrmOutbox,
  type CrmHandlerDeps,
} from "@/lib/outbox/handlers/crm";
import {
  createSupabasePochtaStore,
  handlePochtaOutbox,
  markPochtaRowDead,
  POCHTA_CREATE_CANCEL_MAX_ATTEMPTS,
  SUPPORTED_POCHTA_OUTBOX_TOPICS,
  type PochtaHandlerDeps,
} from "@/lib/outbox/handlers/pochta";
import {
  handleTelegramOutbox,
  keepOldRowAlive,
  SUPPORTED_OUTBOX_TOPICS,
  type OutboxHandlerResult,
  type OutboxRow,
  type TelegramHandlerStore,
  type TelegramOrderBundle,
} from "@/lib/outbox/handlers/telegram";

export interface OutboxWorkerStore extends TelegramHandlerStore {
  claim(
    topics: string[],
    limit: number,
    lockSec: number,
    ids?: number[] | null,
  ): Promise<OutboxRow[]>;
  /** Vaqti kelgan xabarlar, har do'konga navbat bilan. Bo'lmasa `claim` o'zi id tartibida oladi. */
  listDueInRounds?(topics: string[]): Promise<number[]>;
  complete(id: number, note?: string | null): Promise<void>;
  fail(
    id: number,
    error: string,
    opts?: {
      retryAfterSec?: number;
      countAttempt?: boolean;
      forceDead?: boolean;
    },
  ): Promise<{ status: string } | null>;
  findPendingIdsForOrder(orderId: string, topics: string[]): Promise<number[]>;
  enqueueStalePochtaSyncs?(limit?: number): Promise<number>;
  enqueueDueAgentCalls?(limit?: number): Promise<number>;
}

export interface OutboxRunStats {
  claimed: number;
  done: number;
  retried: number;
  dead: number;
  elapsedMs: number;
}

/** Bitta ishchining umridan uzun: yuboruvchi o'chib qolsa ham qulf abadiy turmaydi. */
const CARD_LOCK_MS = 60_000;
const CARD_LOCK_SLOT = "1970-01-01T00:00:00.000Z";
const DUE_WINDOW_SIZE = 1000;
const DUE_WINDOWS = 5;
/** Shuncha qismdan keyin ro'yxat yangilanadi: ish paytida tushgan boshqa do'kon xabari oxirini kutmaydi. */
const DUE_REFRESH_BATCHES = 5;

export function createSupabaseOutboxStore(): OutboxWorkerStore {
  const db = adminDb();

  return {
    async claim(topics, limit, lockSec, ids = null) {
      const { data, error } = await db.rpc("outbox_claim", {
        p_topics: topics,
        p_limit: limit,
        p_lock_sec: lockSec,
        p_ids: ids && ids.length > 0 ? ids : null,
      });
      if (error) {
        throw new Error(`outbox_claim xatosi: ${error.message}`);
      }
      return (data ?? []) as OutboxRow[];
    },

    async listDueInRounds(topics) {
      const due: { id: number; workspace_id: string }[] = [];
      const seen = new Set<string>();
      const nowIso = new Date().toISOString();
      // Bitta do'kon butun oynani egallasa, keyingi so'rov uni chetlab o'tib qolganlarini topadi
      for (let i = 0; i < DUE_WINDOWS; i += 1) {
        // Shart `outbox_claim` dagi bilan bir xil
        let query = db
          .from("outbox")
          .select("id, workspace_id")
          .in("topic", topics)
          .or(
            `and(status.eq.pending,next_attempt_at.lte.${nowIso}),and(status.eq.processing,or(locked_until.is.null,locked_until.lt.${nowIso}))`,
          );
        if (seen.size > 0) query = query.not("workspace_id", "in", `(${[...seen].join(",")})`);
        const { data, error } = await query.order("id", { ascending: true }).limit(DUE_WINDOW_SIZE);
        if (error) {
          throw new Error(`outbox navbatini o'qish xatosi: ${error.message}`);
        }
        for (const row of data ?? []) {
          due.push({ id: Number(row.id), workspace_id: String(row.workspace_id) });
          seen.add(String(row.workspace_id));
        }
        if ((data ?? []).length < DUE_WINDOW_SIZE) break;
      }
      return workspaceRounds(due).map((row) => row.id);
    },

    async complete(id, note = null) {
      const { error } = await db.rpc("outbox_complete", {
        p_id: id,
        p_note: note,
      });
      if (error) {
        throw new Error(`outbox_complete xatosi: ${error.message}`);
      }
    },

    async fail(id, errText, opts) {
      const { data, error } = await db.rpc("outbox_fail", {
        p_id: id,
        p_error: errText,
        p_retry_after_sec: opts?.retryAfterSec ?? null,
        p_count_attempt: opts?.countAttempt ?? true,
        p_force_dead: opts?.forceDead ?? false,
      });
      if (error) {
        throw new Error(`outbox_fail xatosi: ${error.message}`);
      }
      const row = Array.isArray(data) ? data[0] : data;
      return row ? { status: String(row.status) } : null;
    },

    async findPendingIdsForOrder(orderId, topics) {
      const { data, error } = await db
        .from("outbox")
        .select("id")
        .eq("order_id", orderId)
        .in("topic", topics)
        .eq("status", "pending")
        .lte("next_attempt_at", new Date().toISOString())
        .order("id", { ascending: true })
        .limit(10);
      if (error) {
        throw new Error(`findPendingIdsForOrder xatosi: ${error.message}`);
      }
      return (data ?? []).map((row) => Number(row.id));
    },

    async getWorkspaceChatId(workspaceId: string): Promise<number | null> {
      const { data: ws, error } = await db
        .from("workspaces")
        .select("telegram_chat_id")
        .eq("id", workspaceId)
        .maybeSingle();
      if (error) {
        throw new Error(`getWorkspaceChatId xatosi: ${error.message}`);
      }
      if (!ws || ws.telegram_chat_id == null) {
        return null;
      }
      return Number(ws.telegram_chat_id);
    },

    async getAccessReminderTarget(workspaceId: string) {
      const { data: ws, error } = await db
        .from("workspaces")
        .select(
          "name, is_trial, access_until, blocked_at, owner_telegram_id, telegram_chat_id",
        )
        .eq("id", workspaceId)
        .maybeSingle();
      if (error) {
        throw new Error(`getAccessReminderTarget xatosi: ${error.message}`);
      }
      if (!ws) return null;
      return {
        shopName: String(ws.name),
        isTrial: ws.is_trial === true,
        accessUntil: ws.access_until ? String(ws.access_until) : null,
        blocked: Boolean(ws.blocked_at),
        ownerTelegramId:
          ws.owner_telegram_id != null ? Number(ws.owner_telegram_id) : null,
        groupChatId: ws.telegram_chat_id != null ? Number(ws.telegram_chat_id) : null,
      };
    },

    async getOpsChatId(): Promise<number | null> {
      const { data, error } = await db
        .from("platform_settings")
        .select("ops_chat_id")
        .eq("id", 1)
        .maybeSingle();
      if (error) {
        throw new Error(`getOpsChatId xatosi: ${error.message}`);
      }
      if (!data || data.ops_chat_id == null) {
        return null;
      }
      return Number(data.ops_chat_id);
    },

    async getOrderBundle(
      workspaceId: string,
      orderId: string,
    ): Promise<TelegramOrderBundle | null> {
      const { data: ws, error: wsErr } = await db
        .from("workspaces")
        .select("id, telegram_chat_id")
        .eq("id", workspaceId)
        .maybeSingle();
      if (wsErr) throw new Error(`workspaces select xatosi: ${wsErr.message}`);
      if (!ws) return null;

      const { data: order, error: orderErr } = await db
        .from("orders")
        .select(
          "id, workspace_id, product_id, offer_id, customer_id, number, stage, payment_status, fulfillment_status, status_version, payment_method, total_tiyin, paid_tiyin, manual_refund_tiyin, prepay_tiyin, discount_tiyin, customer_name, customer_phone, region, district, address, customer_comment, utm_source, utm_medium, utm_campaign, utm_content, utm_term, telegram_message_id, created_at",
        )
        .eq("id", orderId)
        .eq("workspace_id", workspaceId)
        .maybeSingle();
      if (orderErr) throw new Error(`orders select xatosi: ${orderErr.message}`);
      if (!order) return null;

      const { data: product } = await db
        .from("products")
        .select("name")
        .eq("id", order.product_id)
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      let offerTitle: string | null = null;
      if (order.offer_id) {
        const { data: offer } = await db
          .from("funnel_offers")
          .select("title")
          .eq("id", order.offer_id)
          .eq("workspace_id", workspaceId)
          .maybeSingle();
        offerTitle = offer?.title ?? null;
      }

      const { data: events } = await db
        .from("order_events")
        .select("type, to_value, actor, created_at, data")
        .eq("order_id", orderId)
        .eq("workspace_id", workspaceId)
        .in("type", ["telegram_action", "fulfillment"])
        .order("id", { ascending: true });

      const { data: sendRow } = await db
        .from("outbox")
        .select("status")
        .eq("workspace_id", workspaceId)
        .eq("dedupe_key", `tg:new:${orderId}`)
        .maybeSingle();

      const customerHistory = await getCustomerHistorySafe(db, {
        workspaceId,
        customerId: String(order.customer_id),
        customerPhone: String(order.customer_phone),
        before: String(order.created_at),
        excludeOrderId: String(order.id),
      });

      // Fix #13: pochta so'rovi xato bersa, log yozib pochta ma'lumotisiz davom etamiz (lid xabari to'xtamasin!)
      let pochtaContext: TelegramOrderBundle["pochta"] = null;
      try {
        const [intRes, shipRes] = await Promise.all([
          db
            .from("integrations")
            .select("status, config")
            .eq("workspace_id", workspaceId)
            .eq("provider", "oson_pochta")
            .maybeSingle(),
          db
            .from("pochta_shipments")
            .select("id, external_ref, state, tracking, pochta_status, is_test, error_code")
            .eq("workspace_id", workspaceId)
            .eq("order_id", orderId)
            .order("seq", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);

        if (intRes.error) throw new Error(intRes.error.message);
        if (shipRes.error) throw new Error(shipRes.error.message);

        const cfg =
          intRes.data?.config &&
          typeof intRes.data.config === "object" &&
          !Array.isArray(intRes.data.config)
            ? (intRes.data.config as Record<string, unknown>)
            : {};
        const connected =
          intRes.data?.status === "connected" &&
          typeof cfg.key_verified_at === "string" &&
          cfg.key_verified_at.trim().length > 0 &&
          cfg.has_webhook_secret === true;
        const testMode = cfg.test_mode !== false;
        const autoDeliver = cfg.auto_deliver === true;

        let cancelPending = false;
        if (shipRes.data && String(shipRes.data.state) === "active") {
          const { data: pendingCancels, error: cancelErr } = await db
            .from("outbox")
            .select("id, payload")
            .eq("workspace_id", workspaceId)
            .eq("order_id", orderId)
            .eq("topic", "pochta.cancel")
            .in("status", ["pending", "processing"])
            .limit(5);
          if (cancelErr) throw new Error(cancelErr.message);
          const shipId = String(shipRes.data.id);
          cancelPending = (pendingCancels ?? []).some(
            (r) =>
              r.payload &&
              typeof r.payload === "object" &&
              (r.payload as Record<string, unknown>).shipment_id === shipId,
          );
        }

        if (connected || shipRes.data) {
          pochtaContext = {
            connected,
            testMode,
            autoDeliver,
            cancelPending,
            shipment: shipRes.data
              ? {
                  id: String(shipRes.data.id),
                  externalRef: String(shipRes.data.external_ref),
                  state: String(shipRes.data.state),
                  tracking: shipRes.data.tracking
                    ? String(shipRes.data.tracking)
                    : null,
                  pochtaStatus: shipRes.data.pochta_status
                    ? String(shipRes.data.pochta_status)
                    : null,
                  isTest: Boolean(shipRes.data.is_test),
                  errorCode: shipRes.data.error_code
                    ? String(shipRes.data.error_code)
                    : null,
                }
              : null,
          };
        }
      } catch (pochtaErr) {
        console.error(
          "[outbox] getOrderBundle pochta context xatosi:",
          pochtaErr instanceof Error ? pochtaErr.message : "Noma'lum xato",
        );
        pochtaContext = null;
      }

      // Agent so'rovi xato bersa, log yozib agentsiz davom etamiz (lid xabari to'xtamasin!)
      let agentCallContext: TelegramOrderBundle["agentCall"] = null;
      try {
        agentCallContext = await loadAgentCallView(db, workspaceId, orderId);
      } catch (agentErr) {
        console.error(
          "[outbox] getOrderBundle agent context xatosi:",
          agentErr instanceof Error ? agentErr.message : "Noma'lum xato",
        );
        agentCallContext = null;
      }

      return {
        workspace: {
          id: String(ws.id),
          telegramChatId:
            ws.telegram_chat_id != null ? Number(ws.telegram_chat_id) : null,
        },
        order: {
          id: String(order.id),
          workspaceId: String(order.workspace_id),
          number: Number(order.number),
          stage: order.stage as OrderStage,
          paymentStatus: order.payment_status as PaymentStatus,
          fulfillmentStatus: order.fulfillment_status as FulfillmentStatus,
          statusVersion: Number(order.status_version),
          paymentMethod: order.payment_method ? String(order.payment_method) : null,
          totalTiyin: order.total_tiyin as string | number,
          paidTiyin: order.paid_tiyin as string | number,
          manualRefundTiyin: order.manual_refund_tiyin as string | number,
          prepayTiyin: order.prepay_tiyin as string | number,
          discountTiyin: order.discount_tiyin as string | number,
          customerName: String(order.customer_name),
          customerPhone: String(order.customer_phone),
          region: order.region ? String(order.region) : null,
          district: order.district ? String(order.district) : null,
          address: order.address ? String(order.address) : null,
          customerComment: order.customer_comment
            ? String(order.customer_comment)
            : null,
          utmSource: order.utm_source ? String(order.utm_source) : null,
          utmMedium: order.utm_medium ? String(order.utm_medium) : null,
          utmCampaign: order.utm_campaign ? String(order.utm_campaign) : null,
          utmContent: order.utm_content ? String(order.utm_content) : null,
          utmTerm: order.utm_term ? String(order.utm_term) : null,
          telegramMessageId:
            order.telegram_message_id != null
              ? Number(order.telegram_message_id)
              : null,
          createdAt: String(order.created_at),
        },
        productTitle: product?.name ? String(product.name) : "Mahsulot",
        offerTitle,
        auditEvents: (events ?? []).map((evt) => ({
          type: String(evt.type),
          toValue: evt.to_value != null ? String(evt.to_value) : null,
          actor: String(evt.actor),
          createdAt: String(evt.created_at),
          data:
            evt.data && typeof evt.data === "object"
              ? (evt.data as Record<string, unknown>)
              : null,
        })),
        sendOutboxStatus: sendRow?.status ? String(sendRow.status) : null,
        customerHistory,
        pochta: pochtaContext,
        agentCall: agentCallContext,
      };
    },

    async enqueueStalePochtaSyncs(limit = 5) {
      const { data, error } = await db.rpc("enqueue_stale_pochta_syncs", {
        p_limit: limit,
      });
      if (error) {
        throw new Error(`enqueue_stale_pochta_syncs xatosi: ${error.message}`);
      }
      return typeof data === "number" ? data : Number(data ?? 0);
    },

    async enqueueDueAgentCalls(limit = 5) {
      const { data, error } = await db.rpc("enqueue_due_agent_calls", {
        p_limit: limit,
      });
      if (error) {
        throw new Error(`enqueue_due_agent_calls xatosi: ${error.message}`);
      }
      return typeof data === "number" ? data : Number(data ?? 0);
    },

    async setTelegramMessageId(workspaceId, orderId, messageId) {
      const { error } = await db.rpc("set_telegram_message_id", {
        p_workspace_id: workspaceId,
        p_order_id: orderId,
        p_message_id: messageId,
      });
      if (error) {
        throw new Error(`set_telegram_message_id xatosi: ${error.message}`);
      }
    },

    async lockCardSend(orderId) {
      const key = `lock:tg-card:${orderId}`;
      const lease = { expires_at: new Date(Date.now() + CARD_LOCK_MS).toISOString() };
      // Muddati o'tgan qulfni faqat bittasi yangilay oladi, yo'q qulfni faqat bittasi yarata oladi (asosiy kalit)
      const taken = await db
        .from("rate_limits")
        .update(lease)
        .eq("key", key)
        .eq("window_start", CARD_LOCK_SLOT)
        .lt("expires_at", new Date().toISOString())
        .select("key");
      if (taken.error) throw new Error(`lockCardSend xatosi: ${taken.error.message}`);
      if (taken.data.length === 0) {
        const { error } = await db.from("rate_limits").insert({ key, window_start: CARD_LOCK_SLOT, count: 1, ...lease });
        if (error?.code === "23505") return null;
        if (error) throw new Error(`lockCardSend xatosi: ${error.message}`);
      }
      return async () => {
        // Faqat o'zimiz olgan qulf: muddati o'tib boshqaga o'tgan bo'lsa tegilmaydi
        await db.from("rate_limits").delete().eq("key", key).eq("expires_at", lease.expires_at);
      };
    },
  };
}

async function processSingleRow(
  row: OutboxRow,
  store: OutboxWorkerStore,
  telegram?: TelegramClient,
  now?: () => number,
  capiStore?: CapiHandlerStore,
  crmDeps?: CrmHandlerDeps,
  pochtaDeps?: PochtaHandlerDeps,
  agentDeps?: AgentHandlerDeps,
  deadlineMs?: number,
  capiTimeoutMs?: number,
): Promise<"done" | "retried" | "dead"> {
  let res: OutboxHandlerResult;
  if (
    row.topic === "telegram.send" ||
    row.topic === "telegram.edit" ||
    row.topic === "telegram.reply"
  ) {
    res = await handleTelegramOutbox(row, { store, telegram, now, deadlineMs });
  } else if (row.topic === "capi.send") {
    res = await handleCapiOutbox(row, {
      store: capiStore ?? createSupabaseCapiStore(),
      now,
      timeoutMs: capiTimeoutMs,
    });
  } else if (
    row.topic === "pochta.geo" ||
    row.topic === "pochta.create" ||
    row.topic === "pochta.cancel" ||
    row.topic === "pochta.sync"
  ) {
    res = await handlePochtaOutbox(row, {
      store: pochtaDeps?.store ?? createSupabasePochtaStore(),
      fetchImpl: pochtaDeps?.fetchImpl,
      now,
      timeoutMs: pochtaDeps?.timeoutMs,
    });
  } else if (
    row.topic === "agent.setup" ||
    row.topic === "agent.call" ||
    row.topic === "agent.sync" ||
    row.topic === "agent.transcript"
  ) {
    res = await handleAgentOutbox(row, {
      store: agentDeps?.store ?? createSupabaseAgentStore(),
      fetchImpl: agentDeps?.fetchImpl,
      now,
      timeoutMs: agentDeps?.timeoutMs,
    });
  } else if (row.topic === "crm.upsert" || row.topic === "crm.update") {
    res = await handleCrmOutbox(row, {
      store: crmDeps?.store ?? createSupabaseCrmStore(),
      now,
      timeoutMs: crmDeps?.timeoutMs,
      lookupImpl: crmDeps?.lookupImpl,
      requestImpl: crmDeps?.requestImpl,
    });
  } else {
    res = {
      outcome: "retry",
      error: `Handler mavjud emas: ${row.topic}`,
      countAttempt: false,
    };
  }

  res = keepOldRowAlive(row, res, (now ?? Date.now)());

  if (res.outcome === "done") {
    await store.complete(row.id, res.note ?? null);
    return "done";
  }

  if (res.leaveLocked) return "retried";

  // Item 8: pochta.create va pochta.cancel max 5 urinish (~15 daq), 5-sida forceDead
  const isShortPochtaTopic =
    row.topic === "pochta.create" || row.topic === "pochta.cancel";
  const isShortAgentTopic =
    row.topic === "agent.call" || row.topic === "agent.setup";
  const forceDead =
    Boolean(res.forceDead) ||
    (isShortPochtaTopic &&
      res.countAttempt !== false &&
      row.attempts + 1 >= POCHTA_CREATE_CANCEL_MAX_ATTEMPTS) ||
    (isShortAgentTopic &&
      res.countAttempt !== false &&
      row.attempts + 1 >= AGENT_CALL_MAX_ATTEMPTS);

  const failRes = await store.fail(row.id, res.error, {
    retryAfterSec: res.retryAfterSec,
    countAttempt: res.countAttempt,
    forceDead,
  });
  if (failRes?.status === "dead") {
    if (row.topic.startsWith("pochta.")) {
      try {
        await markPochtaRowDead(
          row,
          pochtaDeps?.store ?? createSupabasePochtaStore(),
        );
      } catch (err) {
        captureServerException(err, {
          tags: { source: "outbox", topic: row.topic },
          extra: { outboxId: row.id, orderId: row.order_id },
        });
      }
    } else if (row.topic.startsWith("agent.")) {
      try {
        await markAgentRowDead(
          row,
          agentDeps?.store ?? createSupabaseAgentStore(),
        );
      } catch (err) {
        captureServerException(err, {
          tags: { source: "outbox", topic: row.topic },
          extra: { outboxId: row.id, orderId: row.order_id },
        });
      }
    }
    if (!row.topic.startsWith("crm.")) {
      captureServerException(new Error(`Outbox dead: ${row.topic}`), {
        tags: { source: "outbox", topic: row.topic },
        extra: { outboxId: row.id, orderId: row.order_id },
      });
    }
    return "dead";
  }
  return "retried";
}

/**
 * Bitta qatordagi kutilmagan xato (baza, buzuq ma'lumot) navbatni to'xtatmasin. Navbat `id` tartibida
 * olinadi: urinish sanalmasa, buzuq qator har daqiqa birinchi bo'lib chiqib, hamma do'konni ushlab turardi.
 */
async function processRowSafely(
  row: OutboxRow,
  store: OutboxWorkerStore,
  run: () => Promise<"done" | "retried" | "dead">,
): Promise<"done" | "retried" | "dead"> {
  try {
    return await run();
  } catch (err) {
    captureServerException(err, {
      tags: { source: "outbox", topic: row.topic },
      extra: { outboxId: row.id, orderId: row.order_id },
    });
    // Baza butunlay uzilgan bo'lsa bu ham xato beradi: worker to'xtaydi, qulf 60 s da o'zi ochiladi
    const failRes = await store.fail(row.id, "internal_error", { countAttempt: true });
    return failRes?.status === "dead" ? "dead" : "retried";
  }
}

const CRON_HARD_BUDGET_MS = 55_000;
/** Qator qulfi 60 s: undan oldin tugatamiz, aks holda boshqa ishchi shu xabarni parallel oladi. */
const FAST_PATH_HARD_BUDGET_MS = 45_000;
/** Oxirgi so'rovdan keyin natijani bazaga yozishga qoldiriladi: so'rovlar chegaradan shuncha oldin tugaydi. */
const DB_RESERVE_MS = 5_000;
/** Javobini kutishga shuncha vaqt yetmasa xabar boshlanmaydi. Telegram'da yangi xabarga yetishini handler tekshiradi. */
const MIN_ROW_BUDGET_MS = 5_000;
const CAPI_MIN_ROW_BUDGET_MS = META_CAPI_TIMEOUT_MS + 500;

/**
 * Vaqt yetmagan qator boshlanmaydi va bazaga ham yozilmaydi: 20 ta yozuv sekin bazada chegaradan chiqarardi.
 * Uni qulfning tugashi qaytaradi (`outbox_claim`): urinish sanalmaydi, 24 soatdan eskisi ham "dead" bo'lmaydi.
 */
function hasTimeFor(row: OutboxRow, leftMs: number): boolean {
  return leftMs >= (row.topic === "capi.send" ? CAPI_MIN_ROW_BUDGET_MS : MIN_ROW_BUDGET_MS);
}


/** So'rov javobsiz shuncha kutgan bo'lsa xizmat osilgan. Tez qaytgan 429 yoki 500 bunga kirmaydi. */
const HUNG_ROW_MS = 10_000;
/**
 * Ketma-ket shuncha marta osilsa, shu xizmatning xabarlari bu yurishda boshqa olinmaydi. Karta shoshilinch: bitta
 * tasodifiy kechikish uchun to'xtatilmaydi. Meta hodisasi 1-2 daqiqa kutsa zarari yo'q.
 */
const HUNG_ROWS_LIMIT: Record<string, number> = { telegram: 2, capi: 1 };
/** Telegram osilib vaqtning yarmini yegan bo'lsa, Meta'ga shuncha beriladi: sog'lom bo'lsa yetadi. */
const CAPI_SHORT_TIMEOUT_MS = 3_000;
/** Pochta, GAPI yoki CRM'da tayyor xabar bo'lsa, katta Telegram navbati shu vaqtdan keyin ularga yo'l beradi. */
const YIELD_TO_SERVICES_AFTER_MS = 35_000;

/** Pochta va GAPI qatorining 6 soniyalik vaqti deyarli tugagan: server javob bermayapti. */
const HUNG_SERVER_MS = 5_000;

const POCHTA_MAX_SLICE_MS = 12_000;
const POCHTA_MIN_CLAIM_BUDGET_MS = 7_000;
const POCHTA_MIN_REQUEST_BUDGET_MS = 6_500;
const AGENT_MAX_SLICE_MS = 8_000;
const AGENT_MIN_CLAIM_BUDGET_MS = 6_500;
const AGENT_MIN_REQUEST_BUDGET_MS = 6_200;
const CRM_MAX_SLICE_MS = 15_000;
const CRM_MIN_CLAIM_BUDGET_MS = 6_000;
const CRM_MIN_REQUEST_BUDGET_MS = 5_500;

async function runIsolatedOutboxSlice(params: {
  topics: readonly string[];
  batchLimit: number;
  lockSec: number;
  startedAt: number;
  maxSliceMs: number;
  minClaimBudgetMs: number;
  minRequestBudgetMs: number;
  /** Hamma do'kon bitta serverga boradi: bittasi osilsa qolganlari ham osiladi. CRM'da har do'konniki alohida. */
  sharedServer?: boolean;
  store: OutboxWorkerStore;
  now: () => number;
  runRow: (row: OutboxRow) => Promise<"done" | "retried" | "dead">;
  onRowDead?: (row: OutboxRow) => Promise<void>;
}): Promise<{ claimed: number; done: number; retried: number; dead: number }> {
  const elapsedBefore = params.now() - params.startedAt;
  const budgetMs = Math.min(
    params.maxSliceMs,
    CRON_HARD_BUDGET_MS - DB_RESERVE_MS - elapsedBefore,
  );
  if (budgetMs < params.minClaimBudgetMs) {
    return { claimed: 0, done: 0, retried: 0, dead: 0 };
  }

  const deadlineMs = params.startedAt + elapsedBefore + budgetMs;
  const topicSet = new Set<string>(params.topics);
  const rawClaimed = await params.store.claim(
    [...params.topics],
    params.batchLimit,
    params.lockSec,
    null,
  );
  const rows = workspaceRounds(rawClaimed.filter((r) => topicSet.has(r.topic)));

  let done = 0;
  let retried = 0;
  let dead = 0;
  const failedWorkspaces = new Set<string>();
  let serverHung = false;

  for (const row of rows) {
    // Shu do'konning oldingi qatori hozirgina yiqildi yoki so'rov va yozuvga vaqt yetmaydi: qator boshlanmaydi va bazaga
    // yozilmaydi. Qulfi 60 soniyada tugagach o'sha urinish soni bilan qaytadi, eskisi ham "dead" bo'lmaydi.
    if (serverHung || failedWorkspaces.has(row.workspace_id) || deadlineMs - params.now() <= params.minRequestBudgetMs) {
      retried += 1;
      continue;
    }

    const rowStartedAt = params.now();
    let outcome: "done" | "retried" | "dead";
    try {
      outcome = await params.runRow(row);
    } catch (err) {
      // Bitta do'kondagi ichki xato (Vault, baza) boshqa do'konlar navbatini to'xtatmasin
      captureServerException(err, {
        tags: { source: "outbox", topic: row.topic },
        extra: { outboxId: row.id, orderId: row.order_id },
      });
      const failRes = await params.store.fail(row.id, "internal_error", {
        countAttempt: true,
      });
      if (failRes?.status === "dead") {
        await params.onRowDead?.(row);
        outcome = "dead";
      } else {
        outcome = "retried";
      }
    }
    if (params.sharedServer && outcome !== "done" && params.now() - rowStartedAt >= HUNG_SERVER_MS) serverHung = true;
    if (outcome === "done") done += 1;
    else if (outcome === "dead") dead += 1;
    else {
      retried += 1;
      failedWorkspaces.add(row.workspace_id);
    }
  }

  return { claimed: rows.length, done, retried, dead };
}

export async function runOutboxWorker(options?: {
  maxDurationMs?: number;
  batchSize?: number;
  lockSec?: number;
  store?: OutboxWorkerStore;
  telegram?: TelegramClient;
  now?: () => number;
  capiStore?: CapiHandlerStore;
  crmDeps?: CrmHandlerDeps;
  pochtaDeps?: PochtaHandlerDeps;
  agentDeps?: AgentHandlerDeps;
  runCrm?: boolean;
  runPochta?: boolean;
  runAgent?: boolean;
}): Promise<OutboxRunStats> {
  const maxDurationMs = options?.maxDurationMs ?? 50_000;
  const batchSize = options?.batchSize ?? 20;
  const lockSec = options?.lockSec ?? 60;
  const now = options?.now ?? Date.now;
  const store = options?.store ?? createSupabaseOutboxStore();

  const startedAt = now();
  const deadlineMs = startedAt + CRON_HARD_BUDGET_MS - DB_RESERVE_MS;
  let claimed = 0;
  let done = 0;
  let retried = 0;
  let dead = 0;

  // Fix #13: 6 soatlik zaxira sinxronlash xatosi worker'ni to'xtatmasin
  if (options?.runPochta !== false && store.enqueueStalePochtaSyncs) {
    try {
      await store.enqueueStalePochtaSyncs(5);
    } catch (err) {
      captureServerException(err, {
        tags: { source: "outbox", phase: "enqueue_stale_pochta_syncs" },
      });
    }
  }

  // M31: GAPI navbatga qo'yish xatosi boshqa navbatlarni to'xtatmasin
  if (options?.runAgent !== false && store.enqueueDueAgentCalls) {
    try {
      await store.enqueueDueAgentCalls(5);
    } catch (err) {
      captureServerException(err, {
        tags: { source: "outbox", phase: "enqueue_due_agent_calls" },
      });
    }
  }

  // Bitta do'konda yuzlab xabar yig'ilib qolsa ham boshqa do'konning xabari uning oxirini kutmaydi
  const listDue = async (topics: string[]): Promise<number[]> => {
    try {
      return (await store.listDueInRounds?.(topics)) ?? [];
    } catch (err) {
      // Navbat tartibi aniqlanmasa ham xabarlar ketaversin: claim id tartibida oladi
      captureServerException(err, { tags: { source: "outbox", phase: "list_due" } });
      return [];
    }
  };
  let rounds: number[] = [];
  let batches = 0;
  // Oxirgi ro'yxatdan hech narsa olinmagan bo'lsa qayta o'qilmaydi: aks holda boshqa worker qulfidagi
  // xabarlar atrofida vaqt tugaguncha aylanib qolardik
  let listUseful = true;
  // Telegram yoki Meta osilib qolsa butun vaqtni yeb, ikkinchisini va pochta, GAPI, CRM navbatini to'sib qo'yardi.
  // To'xtatilgan xizmatning xabarlari qayta olinmaydi ham: 1 200 tasini qulflab chiqishning o'zi vaqtni tugatardi.
  const serviceOf = (topic: string) => topic.split(".")[0];
  const hungInARow = new Map<string, number>();
  const stopped = new Set<string>();
  const noteRow = (topic: string, hung: boolean) => {
    const service = serviceOf(topic);
    hungInARow.set(service, hung ? (hungInARow.get(service) ?? 0) + 1 : 0);
    const hanging = [...hungInARow].filter(([, times]) => times > 0).map(([name]) => name);
    // Ikkalasi birga osilgan bo'lsa ikkinchi urinish kutilmaydi: qolgan navbatlarga vaqt yetmasdi
    const both = new Set([...stopped, ...hanging]).size > 1;
    for (const name of hanging) if (both || hungInARow.get(name)! >= (HUNG_ROWS_LIMIT[name] ?? 1)) stopped.add(name);
  };

  const serviceTopics = [
    ...(options?.runPochta !== false ? SUPPORTED_POCHTA_OUTBOX_TOPICS : []),
    ...(options?.runAgent !== false ? SUPPORTED_AGENT_OUTBOX_TOPICS : []),
    ...(options?.runCrm !== false ? CRM_OUTBOX_TOPICS : []),
  ];
  let servicesWait: boolean | null = null;
  const mustYield = async (): Promise<boolean> => {
    if (now() - startedAt < YIELD_TO_SERVICES_AFTER_MS || serviceTopics.length === 0) return false;
    servicesWait ??= (await listDue(serviceTopics)).length > 0;
    return servicesWait;
  };

  // Birortasini boshlashga vaqt yetmasa yangi qatorlar qulflanmaydi
  while (now() - startedAt < maxDurationMs && deadlineMs - now() >= MIN_ROW_BUDGET_MS) {
    const topics = SUPPORTED_OUTBOX_TOPICS.filter((topic) => !stopped.has(serviceOf(topic)));
    if (topics.length === 0 || (await mustYield())) break;
    if (listUseful && (rounds.length === 0 || batches >= DUE_REFRESH_BATCHES)) {
      rounds = await listDue(topics);
      batches = 0;
      listUseful = false;
    }
    batches += 1;
    const ids = rounds.slice(0, batchSize);
    rounds = rounds.slice(batchSize);
    const claimedRows = await store.claim(
      topics,
      batchSize,
      lockSec,
      ids.length > 0 ? ids : null,
    );
    if (claimedRows.length === 0) {
      // Bu qismni boshqa worker olib bo'lgan: qolganlariga o'tamiz
      if (ids.length > 0) continue;
      break;
    }
    const order = new Map(ids.map((id, index) => [id, index]));
    const rows =
      ids.length > 0
        ? claimedRows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
        : workspaceRounds(claimedRows.sort((a, b) => a.id - b.id));
    claimed += rows.length;
    listUseful = true;

    const stoppedBefore = stopped.size;
    for (const row of rows) {
      if (
        now() - startedAt >= maxDurationMs ||
        !hasTimeFor(row, deadlineMs - now()) ||
        stopped.has(serviceOf(row.topic)) ||
        (await mustYield())
      ) {
        retried += 1;
        continue;
      }
      const capiTimeoutMs = stopped.size > 0 ? CAPI_SHORT_TIMEOUT_MS : undefined;
      const rowStartedAt = now();
      const outcome = await processRowSafely(row, store, () =>
        processSingleRow(row, store, options?.telegram, now, options?.capiStore, undefined, undefined, undefined, deadlineMs, capiTimeoutMs),
      );
      const hungAfterMs = row.topic === "capi.send" ? (capiTimeoutMs ?? HUNG_ROW_MS) : HUNG_ROW_MS;
      noteRow(row.topic, outcome !== "done" && now() - rowStartedAt >= hungAfterMs);
      if (outcome === "done") done += 1;
      else if (outcome === "dead") dead += 1;
      else retried += 1;
    }
    if (stopped.size > stoppedBefore) {
      // Eski ro'yxatda asosan to'xtatilgan xizmatning xabarlari bor: qolganlari uchun yangidan o'qiymiz
      rounds = [];
      batches = 0;
    }
  }

  // Pochta qatorlari Telegram/CAPI dan keyin, CRM dan oldin alohida claim qilinadi
  if (options?.runPochta !== false) {
    const pochtaStats = await runIsolatedOutboxSlice({
      topics: SUPPORTED_POCHTA_OUTBOX_TOPICS,
      batchLimit: 10,
      lockSec,
      startedAt,
      maxSliceMs: POCHTA_MAX_SLICE_MS,
      minClaimBudgetMs: POCHTA_MIN_CLAIM_BUDGET_MS,
      minRequestBudgetMs: POCHTA_MIN_REQUEST_BUDGET_MS,
      sharedServer: true,
      store,
      now,
      runRow: (row) =>
        processSingleRow(
          row,
          store,
          options?.telegram,
          now,
          options?.capiStore,
          options?.crmDeps,
          options?.pochtaDeps,
        ),
      onRowDead: async (row) => {
        try {
          await markPochtaRowDead(
            row,
            options?.pochtaDeps?.store ?? createSupabasePochtaStore(),
          );
        } catch (err) {
          captureServerException(err, {
            tags: { source: "outbox", topic: row.topic },
            extra: { outboxId: row.id, orderId: row.order_id },
          });
        }
      },
    });
    claimed += pochtaStats.claimed;
    done += pochtaStats.done;
    retried += pochtaStats.retried;
    dead += pochtaStats.dead;
  }

  // Agent qatorlari pochtadan keyin, CRM dan oldin alohida claim qilinadi (maxSliceMs = 8 000)
  if (options?.runAgent !== false) {
    const agentStats = await runIsolatedOutboxSlice({
      topics: SUPPORTED_AGENT_OUTBOX_TOPICS,
      batchLimit: 10,
      lockSec,
      startedAt,
      maxSliceMs: AGENT_MAX_SLICE_MS,
      minClaimBudgetMs: AGENT_MIN_CLAIM_BUDGET_MS,
      minRequestBudgetMs: AGENT_MIN_REQUEST_BUDGET_MS,
      sharedServer: true,
      store,
      now,
      runRow: (row) =>
        processSingleRow(
          row,
          store,
          options?.telegram,
          now,
          options?.capiStore,
          options?.crmDeps,
          options?.pochtaDeps,
          options?.agentDeps,
        ),
      onRowDead: async (row) => {
        try {
          await markAgentRowDead(
            row,
            options?.agentDeps?.store ?? createSupabaseAgentStore(),
          );
        } catch (err) {
          captureServerException(err, {
            tags: { source: "outbox", topic: row.topic },
            extra: { outboxId: row.id, orderId: row.order_id },
          });
        }
      },
    });
    claimed += agentStats.claimed;
    done += agentStats.done;
    retried += agentStats.retried;
    dead += agentStats.dead;
  }

  // CRM qatorlari Telegram/CAPI va Pochta tugagandan keyin alohida claim qilinadi
  if (options?.runCrm !== false) {
    const crmStats = await runIsolatedOutboxSlice({
      topics: CRM_OUTBOX_TOPICS,
      batchLimit: 10,
      lockSec,
      startedAt,
      maxSliceMs: CRM_MAX_SLICE_MS,
      minClaimBudgetMs: CRM_MIN_CLAIM_BUDGET_MS,
      minRequestBudgetMs: CRM_MIN_REQUEST_BUDGET_MS,
      store,
      now,
      runRow: (row) =>
        processSingleRow(
          row,
          store,
          options?.telegram,
          now,
          options?.capiStore,
          options?.crmDeps,
          options?.pochtaDeps,
          options?.agentDeps,
        ),
    });
    claimed += crmStats.claimed;
    done += crmStats.done;
    retried += crmStats.retried;
    dead += crmStats.dead;
  }

  return {
    claimed,
    done,
    retried,
    dead,
    elapsedMs: Math.max(0, now() - startedAt),
  };
}

export async function runOrderOutboxFastPath(
  orderId: string,
  options?: {
    store?: OutboxWorkerStore;
    telegram?: TelegramClient;
    now?: () => number;
  },
): Promise<OutboxRunStats> {
  if (isE2EFixturesEnabled() && processE2EFixtureTelegramFastPath(orderId)) {
    return { claimed: 1, done: 1, retried: 0, dead: 0, elapsedMs: 0 };
  }

  const now = options?.now ?? Date.now;
  const startedAt = now();
  const store = options?.store ?? createSupabaseOutboxStore();
  const topics = [...SUPPORTED_OUTBOX_TOPICS];
  const ids = await store.findPendingIdsForOrder(orderId, topics);

  if (ids.length === 0) {
    return { claimed: 0, done: 0, retried: 0, dead: 0, elapsedMs: 0 };
  }

  const rows = await store.claim(topics, ids.length, 60, ids);
  let done = 0;
  let retried = 0;
  let dead = 0;

  const deadlineMs = startedAt + FAST_PATH_HARD_BUDGET_MS - DB_RESERVE_MS;
  for (const row of rows) {
    if (!hasTimeFor(row, deadlineMs - now())) {
      retried += 1;
      continue;
    }
    const outcome = await processRowSafely(row, store, () =>
      processSingleRow(row, store, options?.telegram, now, undefined, undefined, undefined, undefined, deadlineMs),
    );
    if (outcome === "done") done += 1;
    else if (outcome === "dead") dead += 1;
    else retried += 1;
  }

  return {
    claimed: rows.length,
    done,
    retried,
    dead,
    elapsedMs: Math.max(0, now() - startedAt),
  };
}

/**
 * Next.js after() orqali javobdan keyin fon ishini ishga tushiradi.
 * Route handler'lar Vitest da request scope tashqarisida chaqirilganda
 * testlarni yiqitmaslik uchun faqat shu xatoni yumshoq o'tkazib yuboradi.
 */
export function scheduleAfter(task: () => Promise<unknown> | void): void {
  const safeTask = async () => {
    try {
      await task();
    } catch (err) {
      console.error(
        "after() fon vazifasi xatosi:",
        err instanceof Error ? err.message : "Noma'lum xato",
      );
    }
  };

  try {
    after(safeTask);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("outside a request scope")) {
      return;
    }
    throw err;
  }
}
