import { adminDb } from "@/lib/db/admin";
import {
  formatCrmMoney,
  sendCrmWebhookRequest,
  type CrmHttpsRequestFn,
  type LookupAllFn,
} from "@/lib/integrations/crm-webhook";
import { parseDbTiyin } from "@/lib/money";
import type {
  OutboxHandlerResult,
  OutboxRow,
} from "@/lib/outbox/handlers/telegram";
import { isErasedPhone } from "@/lib/phone";
import { readJsonSecret } from "@/lib/secrets/vault";

export const CRM_OUTBOX_TOPICS = ["crm.upsert", "crm.update"] as const;

export interface CrmIntegrationRecord {
  status: "connected" | "error" | "disabled";
  url: string | null;
  connectedAt: string | null;
  secret: string | null;
  lastError: string | null;
}

export interface CrmOrderBundle {
  id: string;
  workspaceId: string;
  number: number;
  createdAt: string;
  updatedAt: string;
  stage: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  paymentMethod: string | null;
  cancelReason: string | null;
  productName: string;
  offerTitle: string | null;
  quantity: number;
  totalTiyin: string | number | bigint;
  paidTiyin: string | number | bigint;
  customerName: string;
  customerPhone: string;
  region: string | null;
  district: string | null;
  address: string | null;
  comment: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  fbCampaignId: string | null;
  fbAdsetId: string | null;
  fbAdId: string | null;
}

export interface CrmHandlerStore {
  getCrmIntegration(workspaceId: string): Promise<CrmIntegrationRecord | null>;
  getCrmOrderBundle(
    workspaceId: string,
    orderId: string,
  ): Promise<CrmOrderBundle | null>;
  markCrmIntegrationState(
    workspaceId: string,
    status: "connected" | "error",
    lastError: string | null,
  ): Promise<void>;
}

export interface CrmHandlerDeps {
  store?: CrmHandlerStore;
  now?: () => number;
  timeoutMs?: number;
  lookupImpl?: LookupAllFn;
  requestImpl?: CrmHttpsRequestFn;
}

export function createSupabaseCrmStore(): CrmHandlerStore {
  const db = adminDb();

  return {
    async getCrmIntegration(workspaceId) {
      const { data, error } = await db
        .from("integrations")
        .select("status, config, secret_id, last_error")
        .eq("workspace_id", workspaceId)
        .eq("provider", "crm_webhook")
        .maybeSingle();

      if (error) {
        throw new Error(`CRM integratsiyasini o'qishda xato: ${error.message}`);
      }
      if (!data) return null;

      const cfg =
        data.config && typeof data.config === "object"
          ? (data.config as Record<string, unknown>)
          : {};
      const url = typeof cfg.url === "string" && cfg.url.trim() ? cfg.url.trim() : null;
      const connectedAt =
        typeof cfg.connected_at === "string" && cfg.connected_at.trim()
          ? cfg.connected_at.trim()
          : null;

      let secret: string | null = null;
      if (data.secret_id) {
        const parsed = await readJsonSecret<{ webhook_secret?: string }>(
          String(data.secret_id),
        );
        secret = parsed?.webhook_secret?.trim() || null;
      }

      return {
        status: data.status as "connected" | "error" | "disabled",
        url,
        connectedAt,
        secret,
        lastError: data.last_error ? String(data.last_error) : null,
      };
    },

    async getCrmOrderBundle(workspaceId, orderId) {
      const { data: order, error } = await db
        .from("orders")
        .select(
          "id, workspace_id, number, created_at, updated_at, stage, payment_status, fulfillment_status, payment_method, cancel_reason, quantity, total_tiyin, paid_tiyin, customer_name, customer_phone, region, district, address, customer_comment, utm_source, utm_campaign, utm_content, fb_campaign_id, fb_adset_id, fb_ad_id, product_id, offer_id",
        )
        .eq("id", orderId)
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      if (error) {
        throw new Error(`CRM buyurtma o'qishda xato: ${error.message}`);
      }
      if (!order) return null;

      const [prodRes, offerRes] = await Promise.all([
        db
          .from("products")
          .select("name")
          .eq("id", order.product_id)
          .eq("workspace_id", workspaceId)
          .maybeSingle(),
        order.offer_id
          ? db
              .from("funnel_offers")
              .select("title")
              .eq("id", order.offer_id)
              .eq("workspace_id", workspaceId)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (prodRes.error) {
        throw new Error(`CRM mahsulot o'qishda xato: ${prodRes.error.message}`);
      }
      if (offerRes.error) {
        throw new Error(`CRM paket o'qishda xato: ${offerRes.error.message}`);
      }

      return {
        id: String(order.id),
        workspaceId: String(order.workspace_id),
        number: Number(order.number),
        createdAt: String(order.created_at),
        updatedAt: String(order.updated_at),
        stage: String(order.stage),
        paymentStatus: String(order.payment_status),
        fulfillmentStatus: String(order.fulfillment_status),
        paymentMethod: order.payment_method ? String(order.payment_method) : null,
        cancelReason: order.cancel_reason ? String(order.cancel_reason) : null,
        productName: prodRes.data?.name ? String(prodRes.data.name) : "Mahsulot",
        offerTitle: offerRes.data?.title ? String(offerRes.data.title) : null,
        quantity: Number(order.quantity),
        totalTiyin: order.total_tiyin as string | number,
        paidTiyin: order.paid_tiyin as string | number,
        customerName: String(order.customer_name),
        customerPhone: String(order.customer_phone),
        region: order.region ? String(order.region) : null,
        district: order.district ? String(order.district) : null,
        address: order.address ? String(order.address) : null,
        comment: order.customer_comment ? String(order.customer_comment) : null,
        utmSource: order.utm_source ? String(order.utm_source) : null,
        utmCampaign: order.utm_campaign ? String(order.utm_campaign) : null,
        utmContent: order.utm_content ? String(order.utm_content) : null,
        fbCampaignId: order.fb_campaign_id ? String(order.fb_campaign_id) : null,
        fbAdsetId: order.fb_adset_id ? String(order.fb_adset_id) : null,
        fbAdId: order.fb_ad_id ? String(order.fb_ad_id) : null,
      };
    },

    async markCrmIntegrationState(workspaceId, status, lastError) {
      const { error } = await db
        .from("integrations")
        .update({ status, last_error: lastError })
        .eq("workspace_id", workspaceId)
        .eq("provider", "crm_webhook")
        .neq("status", "disabled"); // so'rov ketayotganda uzilgan ulanish qayta yoqilmasin
      if (error) {
        throw new Error(`CRM holatini yangilashda xato: ${error.message}`);
      }
    },
  };
}

function resolveCrmEventName(
  topic: string,
  payload: Record<string, unknown>,
): "order.created" | "order.updated" | "test" {
  if (payload?.kind === "test") return "test";
  if (topic === "crm.upsert") return "order.created";
  return "order.updated";
}

function buildTestPayload(eventId: string, sentAt: string) {
  return {
    event: "test" as const,
    event_id: eventId,
    sent_at: sentAt,
    order: {
      id: "00000000-0000-4000-8000-000000000000",
      number: 0,
      created_at: sentAt,
      updated_at: sentAt,
      stage: "placed",
      payment_status: "unpaid",
      fulfillment_status: "new",
      payment_method: "cod",
      cancel_reason: null,
      product: "Sinov mahsuloti",
      offer: "1 dona",
      quantity: 1,
      total_uzs: "199000.00",
      paid_uzs: "0.00",
      cod_uzs: "199000.00",
      customer: {
        name: "Sinov Mijoz",
        phone: "998900000000",
        region: "Toshkent shahri",
        district: "Chilonzor tumani",
        address: null,
        comment: null,
      },
      utm: { source: null, campaign: null, content: null },
      fb: { campaign_id: null, adset_id: null, ad_id: null },
    },
  };
}

function buildOrderPayload(
  event: "order.created" | "order.updated",
  eventId: string,
  sentAt: string,
  order: CrmOrderBundle,
) {
  const totalTiyin = parseDbTiyin(order.totalTiyin);
  const paidTiyin = parseDbTiyin(order.paidTiyin);
  const codTiyin =
    order.paymentStatus === "paid" ||
    order.paymentStatus === "refunded" ||
    order.fulfillmentStatus === "cancelled" ||
    order.fulfillmentStatus === "returned"
      ? 0n
      : totalTiyin > paidTiyin
        ? totalTiyin - paidTiyin
        : 0n;

  return {
    event,
    event_id: eventId,
    sent_at: sentAt,
    order: {
      id: order.id,
      number: order.number,
      created_at: order.createdAt,
      updated_at: order.updatedAt,
      stage: order.stage,
      payment_status: order.paymentStatus,
      fulfillment_status: order.fulfillmentStatus,
      payment_method: order.paymentMethod,
      cancel_reason: order.cancelReason,
      product: order.productName,
      offer: order.offerTitle,
      quantity: order.quantity,
      total_uzs: formatCrmMoney(totalTiyin),
      paid_uzs: formatCrmMoney(paidTiyin),
      cod_uzs: formatCrmMoney(codTiyin),
      customer: {
        name: order.customerName,
        phone: order.customerPhone,
        region: order.region,
        district: order.district,
        address: order.address,
        comment: order.comment,
      },
      utm: {
        source: order.utmSource,
        campaign: order.utmCampaign,
        content: order.utmContent,
      },
      fb: {
        campaign_id: order.fbCampaignId,
        adset_id: order.fbAdsetId,
        ad_id: order.fbAdId,
      },
    },
  };
}

function shortenCrmNetworkError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("timeout") || msg.includes("vaqti tugadi")) {
    return "timeout";
  }
  if (msg.includes("DNS")) {
    return "dns_error";
  }
  if (msg.includes("ichki IP") || msg.includes("ruxsat")) {
    return "blocked_host";
  }
  return "network_error";
}

export async function handleCrmOutbox(
  row: OutboxRow,
  deps: CrmHandlerDeps = {},
): Promise<OutboxHandlerResult> {
  const store = deps.store ?? createSupabaseCrmStore();
  const nowMs = (deps.now ?? Date.now)();
  const event = resolveCrmEventName(row.topic, row.payload ?? {});
  const eventId = String(row.id);

  const integration = await store.getCrmIntegration(row.workspace_id);
  if (
    !integration ||
    integration.status === "disabled" ||
    !integration.url ||
    !integration.secret
  ) {
    return { outcome: "done", note: "crm_not_connected" };
  }

  let bodyObj: Record<string, unknown>;
  const sentAt = new Date(nowMs).toISOString();

  if (event === "test") {
    bodyObj = buildTestPayload(eventId, sentAt);
  } else {
    if (integration.connectedAt) {
      const rowMs = Date.parse(row.created_at);
      const connMs = Date.parse(integration.connectedAt);
      if (Number.isFinite(rowMs) && Number.isFinite(connMs) && rowMs < connMs) {
        return { outcome: "done", note: "before_connected_at" };
      }
    }

    const orderId =
      row.order_id ??
      (typeof row.payload?.order_id === "string" ? row.payload.order_id : null);
    if (!orderId) {
      return {
        outcome: "retry",
        error: "missing_order_id",
        countAttempt: false,
        forceDead: true,
      };
    }

    const bundle = await store.getCrmOrderBundle(row.workspace_id, orderId);
    if (!bundle) {
      return { outcome: "done", note: "order_not_found" };
    }
    if (bundle.workspaceId !== row.workspace_id || bundle.id !== orderId) {
      return { outcome: "retry", error: "crm_order_mismatch", countAttempt: false, forceDead: true };
    }
    if (isErasedPhone(bundle.customerPhone)) {
      return { outcome: "done", note: "customer_erased" };
    }

    bodyObj = buildOrderPayload(event, eventId, sentAt, bundle);
  }

  const bodyJson = JSON.stringify(bodyObj);
  const timestampSec = Math.floor(nowMs / 1000);

  // Kabinetda "CRM javob bermayapti" ko'rinishi uchun; status='error' yuborishni to'xtatmaydi
  const markError = async (shortErr: string) => {
    if (integration.status !== "error" || integration.lastError !== shortErr) {
      await store.markCrmIntegrationState(row.workspace_id, "error", shortErr);
    }
  };

  let statusCode: number;
  try {
    const res = await sendCrmWebhookRequest({
      url: integration.url,
      body: bodyJson,
      eventId,
      timestampSec,
      secret: integration.secret,
      timeoutMs: deps.timeoutMs,
      lookupImpl: deps.lookupImpl,
      requestImpl: deps.requestImpl,
    });
    statusCode = res.statusCode;
  } catch (err) {
    const shortErr = shortenCrmNetworkError(err);
    await markError(shortErr);
    return { outcome: "retry", error: shortErr, countAttempt: true };
  }

  if (statusCode >= 200 && statusCode < 300) {
    if (integration.status !== "connected" || integration.lastError !== null) {
      await store.markCrmIntegrationState(row.workspace_id, "connected", null);
    }
    return { outcome: "done", note: `HTTP ${statusCode}` };
  }

  const shortErr = `HTTP ${statusCode}`;
  await markError(shortErr);
  if (statusCode === 408 || statusCode === 429 || statusCode >= 500) {
    return {
      outcome: "retry",
      error: shortErr,
      countAttempt: true,
    };
  }

  // 3xx yoki boshqa 4xx -> dead
  return {
    outcome: "retry",
    error: shortErr,
    countAttempt: true,
    forceDead: true,
  };
}
