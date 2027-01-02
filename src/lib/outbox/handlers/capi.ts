import { adminDb } from "@/lib/db/admin";
import {
  computeCapiValue,
  formatFbc,
  hashNameParts,
  hashPhone,
  hashSha256,
  MetaCapiApiError,
  parseMetaCapiConfig,
  sendMetaCapiEvent,
  type MetaCapiUserData,
} from "@/lib/integrations/meta-capi";
import { parseDbTiyin } from "@/lib/money";
import type { PaymentStatus } from "@/lib/orders/transitions";
import type { OutboxHandlerResult, OutboxRow } from "@/lib/outbox/handlers/telegram";
import { isErasedPhone } from "@/lib/phone";
import { readJsonSecret } from "@/lib/secrets/vault";

export type CapiEventName = "Lead" | "InitiateCheckout" | "Prepaid" | "Purchase";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface CapiOrderBundle {
  workspace: {
    id: string;
    metaPixelId: string | null;
  };
  integration: {
    config: unknown;
    accessToken: string | null;
  } | null;
  order: {
    id: string;
    workspaceId: string;
    customerId: string;
    productId: string;
    paymentStatus: PaymentStatus;
    subtotalTiyin: string | number | bigint;
    prepayTiyin: string | number | bigint;
    paidTiyin: string | number | bigint;
    totalTiyin: string | number | bigint;
    customerName: string;
    customerPhone: string;
    clientIp: string | null;
    clientUserAgent: string | null;
    landingUrl: string | null;
    fbclid: string | null;
    fbc: string | null;
    fbp: string | null;
    createdAt: string;
  };
}

export interface CapiEventRecord {
  status: "sent" | "failed" | "skipped";
  event_id: string;
  fbtrace_id: string | null;
}

export interface CapiHandlerStore {
  getCapiOrderBundle(
    workspaceId: string,
    orderId: string,
  ): Promise<CapiOrderBundle | null>;
  getExistingCapiEvent(
    workspaceId: string,
    orderId: string,
    eventName: CapiEventName,
  ): Promise<CapiEventRecord | null>;
  upsertCapiEvent(input: {
    workspaceId: string;
    orderId: string;
    eventName: CapiEventName;
    eventId: string;
    eventTimeIso: string;
    status: "sent" | "failed" | "skipped";
    fbtraceId?: string | null;
    sentAtIso?: string | null;
  }): Promise<void>;
}

export interface CapiHandlerDeps {
  store?: CapiHandlerStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  testEventCode?: string;
  timeoutMs?: number;
}

export function createSupabaseCapiStore(): CapiHandlerStore {
  const db = adminDb();

  return {
    async getCapiOrderBundle(workspaceId, orderId) {
      const [wsRes, orderRes, intRes] = await Promise.all([
        db
          .from("workspaces")
          .select("id, meta_pixel_id")
          .eq("id", workspaceId)
          .maybeSingle(),
        db
          .from("orders")
          .select(
            "id, workspace_id, customer_id, product_id, payment_status, subtotal_tiyin, prepay_tiyin, paid_tiyin, total_tiyin, customer_name, customer_phone, client_ip, user_agent, landing_url, fbclid, fbc, fbp, created_at",
          )
          .eq("id", orderId)
          .eq("workspace_id", workspaceId)
          .maybeSingle(),
        db
          .from("integrations")
          .select("status, config, secret_id")
          .eq("workspace_id", workspaceId)
          .eq("provider", "meta_capi")
          .eq("status", "connected")
          .maybeSingle(),
      ]);

      if (wsRes.error) throw new Error(wsRes.error.message);
      if (orderRes.error) throw new Error(orderRes.error.message);
      if (!wsRes.data || !orderRes.data) return null;

      let integration: CapiOrderBundle["integration"] = null;
      if (intRes.data?.secret_id) {
        try {
          const secret = await readJsonSecret<{ access_token?: string }>(
            String(intRes.data.secret_id),
          );
          integration = {
            config: intRes.data.config,
            accessToken: secret?.access_token?.trim() || null,
          };
        } catch (err) {
          console.error(
            "[capi] Vault sirini o'qishda xato:",
            err instanceof Error ? err.message : "Noma'lum",
          );
          integration = {
            config: intRes.data.config,
            accessToken: null,
          };
        }
      }

      const o = orderRes.data;
      return {
        workspace: {
          id: String(wsRes.data.id),
          metaPixelId: wsRes.data.meta_pixel_id
            ? String(wsRes.data.meta_pixel_id)
            : null,
        },
        integration,
        order: {
          id: String(o.id),
          workspaceId: String(o.workspace_id),
          customerId: String(o.customer_id),
          productId: String(o.product_id),
          paymentStatus: o.payment_status as PaymentStatus,
          subtotalTiyin: o.subtotal_tiyin as string | number,
          prepayTiyin: o.prepay_tiyin as string | number,
          paidTiyin: o.paid_tiyin as string | number,
          totalTiyin: o.total_tiyin as string | number,
          customerName: String(o.customer_name),
          customerPhone: String(o.customer_phone),
          clientIp: o.client_ip ? String(o.client_ip) : null,
          clientUserAgent: o.user_agent ? String(o.user_agent) : null,
          landingUrl: o.landing_url ? String(o.landing_url) : null,
          fbclid: o.fbclid ? String(o.fbclid) : null,
          fbc: o.fbc ? String(o.fbc) : null,
          fbp: o.fbp ? String(o.fbp) : null,
          createdAt: String(o.created_at),
        },
      };
    },

    async getExistingCapiEvent(workspaceId, orderId, eventName) {
      const { data, error } = await db
        .from("capi_events")
        .select("status, event_id, fbtrace_id")
        .eq("workspace_id", workspaceId)
        .eq("order_id", orderId)
        .eq("event_name", eventName)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as CapiEventRecord | null) ?? null;
    },

    async upsertCapiEvent(input) {
      const { error } = await db.from("capi_events").upsert(
        {
          workspace_id: input.workspaceId,
          order_id: input.orderId,
          event_name: input.eventName,
          event_id: input.eventId,
          event_time: input.eventTimeIso,
          status: input.status,
          fbtrace_id: input.fbtraceId ?? null,
          sent_at: input.sentAtIso ?? null,
        },
        { onConflict: "order_id,event_name" },
      );
      if (error) throw new Error(`capi_events upsert xatosi: ${error.message}`);
    },
  };
}

function isCapiEventName(v: unknown): v is CapiEventName {
  return (
    v === "Lead" ||
    v === "InitiateCheckout" ||
    v === "Prepaid" ||
    v === "Purchase"
  );
}

function resolveEventTime(row: OutboxRow): { iso: string; sec: number } {
  const raw = row.payload?.event_time;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const sec = Math.floor(raw);
    return { iso: new Date(sec * 1000).toISOString(), sec };
  }
  if (typeof raw === "string" && raw.trim()) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return { iso: new Date(ms).toISOString(), sec: Math.floor(ms / 1000) };
    }
  }
  const fallbackMs = Date.parse(row.created_at);
  const safeMs = Number.isFinite(fallbackMs) ? fallbackMs : Date.now();
  return { iso: new Date(safeMs).toISOString(), sec: Math.floor(safeMs / 1000) };
}

function resolveEventAmountTiyin(
  eventName: CapiEventName,
  bundle: CapiOrderBundle,
  payload: Record<string, unknown>,
): bigint {
  if (eventName === "Lead" || eventName === "InitiateCheckout") {
    return parseDbTiyin(bundle.order.subtotalTiyin);
  }
  if (eventName === "Prepaid") {
    const paid = parseDbTiyin(bundle.order.paidTiyin);
    if (paid > 0n) return paid;
    const prepay = parseDbTiyin(bundle.order.prepayTiyin);
    if (prepay > 0n) return prepay;
    return parseDbTiyin(
      (payload.value_tiyin as string | number | undefined) ?? 0,
    );
  }
  return parseDbTiyin(bundle.order.totalTiyin);
}

function resolveWorkspaceTestEventCode(
  rawConfig: unknown,
  nowMs: number,
): string | undefined {
  if (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig)) {
    return undefined;
  }
  const cfg = rawConfig as Record<string, unknown>;
  const code =
    typeof cfg.test_event_code === "string" ? cfg.test_event_code.trim() : "";
  const untilRaw =
    typeof cfg.test_event_until === "string" ? cfg.test_event_until.trim() : "";
  if (!code || !untilRaw) return undefined;
  const untilMs = Date.parse(untilRaw);
  if (!Number.isFinite(untilMs) || untilMs <= nowMs) return undefined;
  return code;
}

export async function handleCapiOutbox(
  row: OutboxRow,
  deps: CapiHandlerDeps = {},
): Promise<OutboxHandlerResult> {
  const orderId =
    row.order_id ??
    (typeof row.payload?.order_id === "string" ? row.payload.order_id : null);
  const rawEventName = row.payload?.event_name;

  if (!orderId || !isCapiEventName(rawEventName)) {
    return {
      outcome: "retry",
      error: "capi.send payload da order_id yoki event_name yaroqsiz",
      countAttempt: false,
      forceDead: true,
    };
  }

  const eventName = rawEventName;
  const eventId =
    typeof row.payload?.event_id === "string" && row.payload.event_id.trim()
      ? row.payload.event_id.trim()
      : `${orderId}:${eventName}`;
  const { iso: eventTimeIso, sec: eventTimeSec } = resolveEventTime(row);
  const nowMs = (deps.now ?? Date.now)();
  const store = deps.store ?? createSupabaseCapiStore();

  // 1. Idempotentlik: allaqachon 'sent' bo'lsa Meta'ga qayta yubormaymiz.
  const existing = await store.getExistingCapiEvent(
    row.workspace_id,
    orderId,
    eventName,
  );
  if (existing?.status === "sent") {
    return { outcome: "done", note: "already_sent" };
  }

  // 2. Buyurtma, mijoz va workspace ma'lumotlari (workspace_id filtri bilan)
  const bundle = await store.getCapiOrderBundle(row.workspace_id, orderId);
  if (!bundle) {
    return {
      outcome: "retry",
      error: "Buyurtma yoki workspace topilmadi",
      countAttempt: false,
      forceDead: true,
    };
  }

  async function markSkipped(reason: string, note: string): Promise<OutboxHandlerResult> {
    console.warn(`[capi] ${eventName} (${orderId}) skipped: ${reason}`);
    await store.upsertCapiEvent({
      workspaceId: row.workspace_id,
      orderId: bundle!.order.id,
      eventName,
      eventId,
      eventTimeIso,
      status: "skipped",
    });
    return { outcome: "done", note };
  }

  // 3. 7 kunlik chegara
  if (nowMs - eventTimeSec * 1000 > SEVEN_DAYS_MS) {
    return markSkipped("7 kundan eski hodisa", "skipped:too_old");
  }

  // 4. Pixel va Vault token tekshiruvi
  const pixelId = bundle.workspace.metaPixelId?.trim() || null;
  const accessToken = bundle.integration?.accessToken?.trim() || null;
  if (!pixelId || !accessToken) {
    return markSkipped("meta_pixel_id yoki CAPI token yo'q", "skipped:not_configured");
  }

  // 5. COD Purchase / Prepaid himoyasi
  if (eventName === "Purchase" && bundle.order.paymentStatus !== "paid") {
    return markSkipped(
      `Purchase uchun payment_status='paid' kerak (hozir: ${bundle.order.paymentStatus})`,
      "skipped:unpaid_purchase",
    );
  }
  if (
    eventName === "Prepaid" &&
    bundle.order.paymentStatus !== "partially_paid"
  ) {
    return markSkipped(
      `Prepaid uchun payment_status='partially_paid' kerak (hozir: ${bundle.order.paymentStatus})`,
      "skipped:not_partially_paid",
    );
  }

  // 6. Valyuta va summa hisobi
  const config = parseMetaCapiConfig(bundle.integration?.config);
  const amountTiyin = resolveEventAmountTiyin(eventName, bundle, row.payload);
  const valRes = computeCapiValue(amountTiyin, config);
  if (!valRes.ok) {
    return markSkipped(valRes.reason, "skipped:currency_rate");
  }

  // 7. user_data (docs/MVP.md 9-bo'lim)
  const userData: MetaCapiUserData = {
    external_id: [hashSha256(bundle.order.customerId)],
    country: [hashSha256("uz")],
  };
  if (!isErasedPhone(bundle.order.customerPhone)) {
    const phHash = hashPhone(bundle.order.customerPhone);
    if (phHash) userData.ph = [phHash];
    const { fn: fnHash, ln: lnHash } = hashNameParts(bundle.order.customerName);
    if (fnHash) userData.fn = [fnHash];
    if (lnHash) userData.ln = [lnHash];
  }
  if (bundle.order.clientIp) userData.client_ip_address = bundle.order.clientIp;
  if (bundle.order.clientUserAgent) {
    userData.client_user_agent = bundle.order.clientUserAgent;
  }
  const fbc = formatFbc(
    bundle.order.fbc,
    bundle.order.fbclid,
    Date.parse(bundle.order.createdAt),
  );
  if (fbc) userData.fbc = fbc;
  if (bundle.order.fbp?.trim()) userData.fbp = bundle.order.fbp.trim();

  const workspaceTestCode = resolveWorkspaceTestEventCode(
    bundle.integration?.config,
    nowMs,
  );
  const testEventCode =
    deps.testEventCode !== undefined
      ? deps.testEventCode
      : (workspaceTestCode ?? process.env.META_TEST_EVENT_CODE);

  try {
    const res = await sendMetaCapiEvent({
      pixelId,
      accessToken,
      testEventCode,
      fetchImpl: deps.fetchImpl,
      timeoutMs: deps.timeoutMs,
      event: {
        event_name: eventName,
        event_time: eventTimeSec,
        event_id: eventId,
        action_source: "website",
        ...(bundle.order.landingUrl
          ? { event_source_url: bundle.order.landingUrl }
          : {}),
        user_data: userData,
        custom_data: {
          currency: valRes.currency,
          value: valRes.value,
          content_ids: [bundle.order.productId],
          content_type: "product",
          order_id: bundle.order.id,
          ...(eventName === "Purchase" &&
          row.payload?.payment_method === "cod"
            ? { payment_method: "cod" as const }
            : {}),
        },
      },
    });

    await store.upsertCapiEvent({
      workspaceId: row.workspace_id,
      orderId: bundle.order.id,
      eventName,
      eventId,
      eventTimeIso,
      status: "sent",
      fbtraceId: res.fbtraceId,
      sentAtIso: new Date(nowMs).toISOString(),
    });
    return { outcome: "done" };
  } catch (err) {
    if (err instanceof MetaCapiApiError) {
      if (err.kind === "client") {
        console.error(`[capi] ${eventName} (${orderId}) 4xx: ${err.message}`);
        await store.upsertCapiEvent({
          workspaceId: row.workspace_id,
          orderId: bundle.order.id,
          eventName,
          eventId,
          eventTimeIso,
          status: "failed",
          fbtraceId: err.fbtraceId ?? null,
        });
      }
      return {
        outcome: "retry",
        error: err.message,
        countAttempt: true,
      };
    }

    return {
      outcome: "retry",
      error: err instanceof Error ? err.message : "Meta CAPI xatosi",
      countAttempt: true,
    };
  }
}
