import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EXPECTED_SCHEMA_VERSION } from "@/config/schema";
import { adminDb } from "@/lib/db/admin";
import {
  AGENT_VERSION,
} from "@/lib/agent/definition";
import {
  parseAvailableLines,
  type GapiAdminSnapshot,
} from "@/lib/agent/service";
import type { OrderAgentCallSummary } from "@/components/panel/OrderAgentCard";
import { maskCrmUrlDomain } from "@/lib/integrations/crm-webhook";
import { computeOsonPochtaVisibleState } from "@/lib/integrations/oson-pochta-service";
import type {
  PochtaShipmentState,
  PochtaShipmentSummary,
} from "@/lib/integrations/oson-pochta-shipments";
import {
  findUnmatchedSelleraDistricts,
  type PochtaDistrictRow,
} from "@/lib/integrations/pochta-districts";
import { getHealthStatus, type HealthPayload } from "@/lib/health";
import {
  LEAD_GUARD_PROVIDER,
  summarizeLeadGuard,
  type LeadGuardSummary,
} from "@/lib/orders/lead-guard";
import {
  evaluateHeartbeatStatus,
  HEARTBEAT_MAX_HOURS,
  OPS_HEARTBEAT_JOBS,
  type OpsHeartbeatHealthState,
  type OpsHeartbeatJob,
  type OpsHeartbeatStatus,
} from "@/lib/ops/heartbeat-limits";
import {
  DB_QUOTA_MB,
  evaluateDbSizeStatus,
  isRetentionStale,
  type DbSizeHealthState,
} from "@/lib/ops/hygiene-limits";
import {
  getCustomerHistorySafe,
  type CustomerOrderHistory,
} from "@/lib/orders/history";
import {
  buildDailyPoints,
  getDailyOrderStats,
  type DailyOrderPoint,
} from "@/lib/orders/daily-stats";
import { isVisibleOrderEvent } from "@/lib/orders/events";
import {
  format as formatMoney,
  parseDbTiyin,
  toSoumNumber,
} from "@/lib/money";
import {
  display as displayPhone,
  ERASED_CUSTOMER_NAME,
  isErasedPhone,
} from "@/lib/phone";
import {
  getE2EFixtureFunnel,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import type { LandingFunnelData } from "@/lib/funnel/queries";
import {
  funnelContentSchema,
  parseFunnelContent,
  type FunnelContent,
} from "@/lib/funnel/schema";
import { parsePaymentSettings } from "@/lib/orders/pricing";
import {
  checkFunnelActivationReadiness,
  utcIsoToTashkentLocalInput,
  type FunnelActivationReadiness,
  type FunnelStatus,
} from "./validation";
import {
  parseOrderSearchQuery,
  type AdminOrdersFilters,
  type AdminPeriod,
} from "./filters";
import { sanitizeAdminError } from "./sanitize";
import {
  buildOverviewSummary,
  getTashkentPeriodStartIso,
  tashkentDateToUtcEndExclusiveIso,
  tashkentDateToUtcStartIso,
  type AdminOverviewSummary,
  type WorkspaceCountRow,
} from "./stats";

export interface AdminWorkspaceOption {
  id: string;
  name: string;
  slug: string;
}

export interface AdminOverviewData extends AdminOverviewSummary {
  period: AdminPeriod;
  fromIso: string;
}

async function countHead(
  promise: PromiseLike<{ count: number | null; error: { message: string } | null }>,
): Promise<number> {
  const { count, error } = await promise;
  if (error) {
    throw new Error(`Admin count so'rovida xato: ${error.message}`);
  }
  return count ?? 0;
}

function isE2EOverviewFixture(): boolean {
  return (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  );
}

/** /admin grafigi: barcha do'konlar bo'yicha kunlik lidlar (faqat asoschi paneli). */
export async function getAdminDailyStats(
  days: number,
  dbOverride?: SupabaseClient,
): Promise<DailyOrderPoint[] | null> {
  if (!dbOverride && isE2EOverviewFixture()) {
    const now = Date.now();
    const rows = [6, 6, 5, 4, 4, 4, 3, 2, 2, 1, 1, 1, 0, 0].map((d, i) => ({
      created_at: new Date(now - d * 86_400_000).toISOString(),
      stage: i % 2 === 0 ? "placed" : "abandoned",
    }));
    return buildDailyPoints(rows, days, new Date(now));
  }
  return getDailyOrderStats(dbOverride ?? adminDb(), {
    workspaceId: null,
    days,
  });
}

/**
 * /admin — har sotuvchi bo'yicha davriy statistika.
 * PostgREST 1000-qator chegarasiga tushmaslik uchun har bir ko'rsatkich alohida
 * select("id", { count: "exact", head: true }) so'rovi bilan olinadi.
 */
export async function getAdminOverview(
  period: AdminPeriod,
  dbOverride?: SupabaseClient,
  now = new Date(),
): Promise<AdminOverviewData> {
  const fromIso = getTashkentPeriodStartIso(period, now);
  if (!dbOverride && isE2EOverviewFixture()) {
    return {
      period,
      fromIso,
      ...buildOverviewSummary([
        {
          workspaceId: "22222222-2222-4222-8222-222222222222",
          workspaceName: "E2E Do'kon",
          workspaceSlug: "test",
          visits: 120,
          leads: 14,
          checkoutOpened: 9,
          cod: 6,
          paid: 3,
          abandoned: 5,
          cancelled: 2,
        },
      ]),
    };
  }
  const db = dbOverride ?? adminDb();
  const { data: workspaces, error: wsErr } = await db
    .from("workspaces")
    .select("id, name, slug")
    .order("created_at", { ascending: true });
  if (wsErr) {
    throw new Error(`Workspaces yuklashda xato: ${wsErr.message}`);
  }

  const wsList = workspaces ?? [];
  const countRows: WorkspaceCountRow[] = await Promise.all(
    wsList.map(async (ws) => {
      const wsId = String(ws.id);
      const [
        visits,
        leads,
        checkoutOpened,
        cod,
        paid,
        abandoned,
        cancelled,
      ] = await Promise.all([
        countHead(
          db
            .from("visits")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", wsId)
            .gte("created_at", fromIso),
        ),
        countHead(
          db
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", wsId)
            .gte("created_at", fromIso),
        ),
        countHead(
          db
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", wsId)
            .gte("created_at", fromIso)
            .or(
              "checkout_opened_at.not.is.null,stage.in.(checkout_opened,payment_started,placed)",
            ),
        ),
        countHead(
          db
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", wsId)
            .gte("created_at", fromIso)
            .eq("stage", "placed")
            .eq("payment_method", "cod"),
        ),
        countHead(
          db
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", wsId)
            .gte("created_at", fromIso)
            .eq("payment_status", "paid"),
        ),
        countHead(
          db
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", wsId)
            .gte("created_at", fromIso)
            .eq("stage", "abandoned"),
        ),
        countHead(
          db
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("workspace_id", wsId)
            .gte("created_at", fromIso)
            .eq("fulfillment_status", "cancelled"),
        ),
      ]);

      return {
        workspaceId: wsId,
        workspaceName: String(ws.name),
        workspaceSlug: String(ws.slug),
        visits,
        leads,
        checkoutOpened,
        cod,
        paid,
        abandoned,
        cancelled,
      };
    }),
  );

  const summary = buildOverviewSummary(countRows);
  return {
    period,
    fromIso,
    ...summary,
  };
}

import {
  extractAllowedAddressFields,
  type OrderAddressField,
} from "@/lib/orders/address";
export { extractAllowedAddressFields, type OrderAddressField };

export interface AdminOrderRow {
  id: string;
  number: number;
  createdAt: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  productName: string;
  offerTitle: string | null;
  quantity: number;
  totalFormatted: string;
  customerName: string;
  customerPhoneDisplay: string;
  location: string;
  addressMissing: boolean;
  stage: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  paymentMethod: string | null;
  utmCampaign: string | null;
}

export interface AdminOrdersPageData {
  items: AdminOrderRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  workspaces: AdminWorkspaceOption[];
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export const ADMIN_ORDERS_PAGE_SIZE = 50;

export async function getAdminOrders(
  filters: AdminOrdersFilters,
  db: SupabaseClient = adminDb(),
): Promise<AdminOrdersPageData> {
  const { data: wsRows, error: wsErr } = await db
    .from("workspaces")
    .select("id, name, slug")
    .order("name", { ascending: true });
  if (wsErr) {
    throw new Error(`Workspaces yuklashda xato: ${wsErr.message}`);
  }
  const workspaces: AdminWorkspaceOption[] = (wsRows ?? []).map((ws) => ({
    id: String(ws.id),
    name: String(ws.name),
    slug: String(ws.slug),
  }));

  const search = parseOrderSearchQuery(filters.q);
  if (search.kind === "unmatched") {
    return {
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: ADMIN_ORDERS_PAGE_SIZE,
      totalPages: 1,
      workspaces,
    };
  }

  let query = db
    .from("orders")
    .select(
      "id, number, created_at, workspace_id, quantity, total_tiyin, customer_name, customer_phone, region, district, stage, payment_status, fulfillment_status, payment_method, utm_campaign, workspaces(name, slug), products(name), funnel_offers(title)",
      { count: "exact" },
    );

  if (filters.workspace) {
    query = query.eq("workspace_id", filters.workspace);
  }
  if (filters.stage) {
    query = query.eq("stage", filters.stage);
  }
  if (filters.payment_status) {
    query = query.eq("payment_status", filters.payment_status);
  }
  if (filters.fulfillment_status) {
    query = query.eq("fulfillment_status", filters.fulfillment_status);
  }
  if (filters.from) {
    query = query.gte("created_at", tashkentDateToUtcStartIso(filters.from));
  }
  if (filters.to) {
    query = query.lt(
      "created_at",
      tashkentDateToUtcEndExclusiveIso(filters.to),
    );
  }
  if (search.kind === "phone") {
    query = query.eq("customer_phone", search.phone);
  } else if (search.kind === "number") {
    query = query.eq("number", search.number);
  }

  const fromIdx = (filters.page - 1) * ADMIN_ORDERS_PAGE_SIZE;
  const toIdx = fromIdx + ADMIN_ORDERS_PAGE_SIZE - 1;
  const { data, count, error } = await query
    .order("created_at", { ascending: false })
    .range(fromIdx, toIdx);

  if (error) {
    throw new Error(`Buyurtmalarni yuklashda xato: ${error.message}`);
  }

  const totalCount = count ?? 0;
  const totalPages = Math.max(
    1,
    Math.ceil(totalCount / ADMIN_ORDERS_PAGE_SIZE),
  );

  const items: AdminOrderRow[] = (data ?? []).map((row) => {
    const ws = firstRelation(
      row.workspaces as
        | { name?: string; slug?: string }
        | Array<{ name?: string; slug?: string }>
        | null,
    );
    const prod = firstRelation(
      row.products as { name?: string } | Array<{ name?: string }> | null,
    );
    const offer = firstRelation(
      row.funnel_offers as { title?: string } | Array<{ title?: string }> | null,
    );
    const locParts = [row.region, row.district].filter(Boolean).map(String);
    const erased = isErasedPhone(String(row.customer_phone));
    const hasRegion = Boolean(row.region && String(row.region).trim());
    const hasDistrict = Boolean(row.district && String(row.district).trim());
    const stage = String(row.stage);
    const fulfillmentStatus = String(row.fulfillment_status);

    return {
      id: String(row.id),
      number: Number(row.number),
      createdAt: String(row.created_at),
      workspaceId: String(row.workspace_id),
      workspaceName: ws?.name ? String(ws.name) : "—",
      workspaceSlug: ws?.slug ? String(ws.slug) : "",
      productName: prod?.name ? String(prod.name) : "—",
      offerTitle: offer?.title ? String(offer.title) : null,
      quantity: Number(row.quantity),
      totalFormatted: formatMoney(
        parseDbTiyin(row.total_tiyin as string | number | null),
      ),
      customerName: erased
        ? ERASED_CUSTOMER_NAME
        : String(row.customer_name),
      customerPhoneDisplay: displayPhone(String(row.customer_phone)),
      location: locParts.length > 0 ? locParts.join(", ") : "—",
      addressMissing:
        stage === "placed" &&
        (fulfillmentStatus === "new" || fulfillmentStatus === "confirmed") &&
        !erased &&
        (!hasRegion || !hasDistrict),
      stage,
      paymentStatus: String(row.payment_status),
      fulfillmentStatus,
      paymentMethod: row.payment_method ? String(row.payment_method) : null,
      utmCampaign: row.utm_campaign ? String(row.utm_campaign) : null,
    };
  });

  return {
    items,
    totalCount,
    page: filters.page,
    pageSize: ADMIN_ORDERS_PAGE_SIZE,
    totalPages,
    workspaces,
  };
}

export interface AdminOrderDetailData {
  order: {
    id: string;
    number: number;
    workspaceId: string;
    workspaceName: string;
    workspaceSlug: string;
    funnelSlug: string;
    productName: string;
    offerTitle: string | null;
    quantity: number;
    stage: string;
    paymentStatus: string;
    fulfillmentStatus: string;
    paymentMethod: string | null;
    createdAt: string;
    updatedAt: string;
    shippedAt: string | null;
    deliveredAt: string | null;
    returnedAt: string | null;
    cancelReason: string | null;
    customerName: string;
    customerPhoneDisplay: string;
    erased: boolean;
    region: string | null;
    district: string | null;
    address: string | null;
    customerComment: string | null;
    location: string;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    utmContent: string | null;
    utmTerm: string | null;
    subtotalFormatted: string;
    discountFormatted: string;
    deliveryFeeFormatted: string;
    totalFormatted: string;
    prepayFormatted: string;
    paidFormatted: string;
    codFormatted: string;
  };
  customerHistory: CustomerOrderHistory | null;
  events: Array<{
    id: number;
    type: string;
    fromValue: string | null;
    toValue: string | null;
    actor: string;
    createdAt: string;
    changedFields?: OrderAddressField[];
  }>;
  payments: Array<{
    id: string;
    provider: string;
    kind: string;
    amountFormatted: string;
    state: string;
    createdAt: string;
    paidAt: string | null;
    expiresAt: string | null;
  }>;
  outbox: Array<{
    id: number;
    topic: string;
    status: string;
    attempts: number;
    lastError: string | null;
    createdAt: string;
  }>;
  capiEvents: Array<{
    id: string;
    eventName: string;
    status: string;
    sentAt: string | null;
    fbtraceId: string | null;
    eventTime: string;
  }>;
  pochtaShipment: PochtaShipmentSummary | null;
  agentCall: OrderAgentCallSummary | null;
}

export async function getAdminOrderDetail(
  orderNumber: number,
  dbOverride?: SupabaseClient,
): Promise<AdminOrderDetailData | null> {
  const hasDbEnv =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  if (!hasDbEnv && isE2EFixturesEnabled()) {
    const fixtureByNum: Record<number, { stage: string; fulfillment: string; payment: string }> = {
      1001: { stage: "placed", fulfillment: "confirmed", payment: "unpaid" },
      1002: { stage: "placed", fulfillment: "shipped", payment: "unpaid" },
      1003: { stage: "placed", fulfillment: "delivered", payment: "paid" },
    };
    const match = fixtureByNum[orderNumber];
    if (!match) return null;
    return {
      order: {
        id: `00000000-0000-4000-8000-00000000${orderNumber}`,
        number: orderNumber,
        workspaceId: "22222222-2222-4222-8222-222222222222",
        workspaceName: "E2E Do'kon",
        workspaceSlug: "test",
        funnelSlug: "test-mahsulot",
        productName: "Aqlli soat",
        offerTitle: "1 dona",
        quantity: 1,
        stage: match.stage,
        paymentStatus: match.payment,
        fulfillmentStatus: match.fulfillment,
        paymentMethod: "cod",
        createdAt: "2026-12-14T10:00:00.000Z",
        updatedAt: "2026-12-14T10:05:00.000000+00:00",
        shippedAt: match.fulfillment === "shipped" || match.fulfillment === "delivered" ? "2026-12-14T11:00:00.000Z" : null,
        deliveredAt: match.fulfillment === "delivered" ? "2026-12-14T12:00:00.000Z" : null,
        returnedAt: null,
        cancelReason: null,
        customerName: "Ali Valiyev",
        customerPhoneDisplay: "+998 90 123 45 67",
        erased: false,
        region: "Toshkent shahri",
        district: "Chilonzor tumani",
        address: null,
        customerComment: null,
        location: "Toshkent shahri, Chilonzor tumani",
        utmSource: "fb",
        utmMedium: null,
        utmCampaign: null,
        utmContent: null,
        utmTerm: null,
        subtotalFormatted: "199 000 so'm",
        discountFormatted: "0 so'm",
        deliveryFeeFormatted: "30 000 so'm",
        totalFormatted: "229 000 so'm",
        prepayFormatted: "0 so'm",
        paidFormatted: match.payment === "paid" ? "229 000 so'm" : "0 so'm",
        codFormatted: match.payment === "paid" ? "0 so'm" : "229 000 so'm",
      },
      customerHistory:
        orderNumber === 1001
          ? { total: 3, delivered: 1, returned: 1, cancelled: 1, open: 1 }
          : { total: 0, delivered: 0, returned: 0, cancelled: 0, open: 0 },
      events: [],
      payments: [],
      outbox: [],
      capiEvents: [],
      pochtaShipment: null,
      agentCall: null,
    };
  }

  const db = dbOverride ?? adminDb();
  const { data: orderRow, error: orderErr } = await db
    .from("orders")
    .select(
      "id, number, workspace_id, customer_id, quantity, subtotal_tiyin, discount_tiyin, delivery_fee_tiyin, total_tiyin, prepay_tiyin, paid_tiyin, cod_tiyin, stage, payment_status, fulfillment_status, payment_method, created_at, updated_at, shipped_at, delivered_at, returned_at, cancel_reason, customer_name, customer_phone, region, district, address, customer_comment, utm_source, utm_medium, utm_campaign, utm_content, utm_term, workspaces(name, slug), products(name), funnels(slug), funnel_offers(title)",
    )
    .eq("number", orderNumber)
    .maybeSingle();

  if (orderErr) {
    throw new Error(`Buyurtmani yuklashda xato: ${orderErr.message}`);
  }
  if (!orderRow) return null;

  const orderId = String(orderRow.id);
  const workspaceId = String(orderRow.workspace_id);

  const [eventsRes, paymentsRes, outboxRes, capiRes, pochtaShipRes, agentCallRes, customerHistory] =
    await Promise.all([
      db
        .from("order_events")
        .select("id, type, from_value, to_value, actor, created_at, data")
        .eq("workspace_id", workspaceId)
        .eq("order_id", orderId)
        .order("id", { ascending: true }),
      db
        .from("payments")
        .select("id, provider, kind, amount_tiyin, state, created_at, paid_at, expires_at")
        .eq("workspace_id", workspaceId)
        .eq("order_id", orderId)
        .order("created_at", { ascending: false }),
      db
        .from("outbox")
        .select("id, topic, status, attempts, last_error, created_at")
        .eq("workspace_id", workspaceId)
        .eq("order_id", orderId)
        .order("created_at", { ascending: false }),
      db
        .from("capi_events")
        .select("id, event_name, status, sent_at, fbtrace_id, event_time")
        .eq("workspace_id", workspaceId)
        .eq("order_id", orderId)
        .order("event_time", { ascending: false }),
      db
        .from("pochta_shipments")
        .select(
          "id, order_id, seq, attempt_no, external_ref, tracking, tracking_url, state, pochta_status, is_test, error_code, last_synced_at, remote_updated_at, created_at, updated_at",
        )
        .eq("workspace_id", workspaceId)
        .eq("order_id", orderId)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from("agent_calls")
        .select(
          "id, kind, attempt, state, end_reason, outcome, error_code, duration_seconds, decision, heard_address, heard_note, callback_text",
        )
        .eq("workspace_id", workspaceId)
        .eq("order_id", orderId)
        .in("state", ["queued", "dialing", "ended", "failed"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      getCustomerHistorySafe(db, {
        workspaceId,
        customerId: String(orderRow.customer_id),
        customerPhone: String(orderRow.customer_phone),
        before: String(orderRow.created_at),
        excludeOrderId: orderId,
      }),
    ]);

  if (eventsRes.error) throw new Error(eventsRes.error.message);
  if (paymentsRes.error) throw new Error(paymentsRes.error.message);
  if (outboxRes.error) throw new Error(outboxRes.error.message);
  if (capiRes.error) throw new Error(capiRes.error.message);
  if (pochtaShipRes.error) throw new Error(pochtaShipRes.error.message);
  if (agentCallRes.error) throw new Error(agentCallRes.error.message);

  const ws = firstRelation(
    orderRow.workspaces as
      | { name?: string; slug?: string }
      | Array<{ name?: string; slug?: string }>
      | null,
  );
  const prod = firstRelation(
    orderRow.products as { name?: string } | Array<{ name?: string }> | null,
  );
  const funnel = firstRelation(
    orderRow.funnels as { slug?: string } | Array<{ slug?: string }> | null,
  );
  const offer = firstRelation(
    orderRow.funnel_offers as { title?: string } | Array<{ title?: string }> | null,
  );
  const locParts = [orderRow.region, orderRow.district]
    .filter(Boolean)
    .map(String);

  return {
    order: {
      id: orderId,
      number: Number(orderRow.number),
      workspaceId,
      workspaceName: ws?.name ? String(ws.name) : "—",
      workspaceSlug: ws?.slug ? String(ws.slug) : "",
      funnelSlug: funnel?.slug ? String(funnel.slug) : "",
      productName: prod?.name ? String(prod.name) : "—",
      offerTitle: offer?.title ? String(offer.title) : null,
      quantity: Number(orderRow.quantity),
      stage: String(orderRow.stage),
      paymentStatus: String(orderRow.payment_status),
      fulfillmentStatus: String(orderRow.fulfillment_status),
      paymentMethod: orderRow.payment_method
        ? String(orderRow.payment_method)
        : null,
      createdAt: String(orderRow.created_at),
      updatedAt: String(orderRow.updated_at),
      shippedAt: orderRow.shipped_at ? String(orderRow.shipped_at) : null,
      deliveredAt: orderRow.delivered_at ? String(orderRow.delivered_at) : null,
      returnedAt: orderRow.returned_at ? String(orderRow.returned_at) : null,
      cancelReason: orderRow.cancel_reason
        ? String(orderRow.cancel_reason)
        : null,
      customerName: isErasedPhone(String(orderRow.customer_phone))
        ? ERASED_CUSTOMER_NAME
        : String(orderRow.customer_name),
      customerPhoneDisplay: displayPhone(String(orderRow.customer_phone)),
      erased: isErasedPhone(String(orderRow.customer_phone)),
      region: orderRow.region ? String(orderRow.region) : null,
      district: orderRow.district ? String(orderRow.district) : null,
      address: orderRow.address ? String(orderRow.address) : null,
      customerComment: orderRow.customer_comment
        ? String(orderRow.customer_comment)
        : null,
      location: locParts.length > 0 ? locParts.join(", ") : "—",
      utmSource: orderRow.utm_source ? String(orderRow.utm_source) : null,
      utmMedium: orderRow.utm_medium ? String(orderRow.utm_medium) : null,
      utmCampaign: orderRow.utm_campaign
        ? String(orderRow.utm_campaign)
        : null,
      utmContent: orderRow.utm_content ? String(orderRow.utm_content) : null,
      utmTerm: orderRow.utm_term ? String(orderRow.utm_term) : null,
      subtotalFormatted: formatMoney(
        parseDbTiyin(orderRow.subtotal_tiyin as string | number | null),
      ),
      discountFormatted: formatMoney(
        parseDbTiyin(orderRow.discount_tiyin as string | number | null),
      ),
      deliveryFeeFormatted: formatMoney(
        parseDbTiyin(orderRow.delivery_fee_tiyin as string | number | null),
      ),
      totalFormatted: formatMoney(
        parseDbTiyin(orderRow.total_tiyin as string | number | null),
      ),
      prepayFormatted: formatMoney(
        parseDbTiyin(orderRow.prepay_tiyin as string | number | null),
      ),
      paidFormatted: formatMoney(
        parseDbTiyin(orderRow.paid_tiyin as string | number | null),
      ),
      codFormatted: formatMoney(
        parseDbTiyin(orderRow.cod_tiyin as string | number | null),
      ),
    },
    customerHistory,
    events: (eventsRes.data ?? [])
      .filter((ev) =>
        isVisibleOrderEvent({
          type: String(ev.type),
          data: (ev as { data?: unknown }).data,
        }),
      )
      .map((ev) => {
        const type = String(ev.type);
        const changedFields =
          type === "address"
            ? extractAllowedAddressFields((ev as { data?: unknown }).data)
            : undefined;
        return {
          id: Number(ev.id),
          type,
          fromValue: ev.from_value ? String(ev.from_value) : null,
          toValue: ev.to_value ? String(ev.to_value) : null,
          actor: String(ev.actor),
          createdAt: String(ev.created_at),
          ...(changedFields ? { changedFields } : {}),
        };
      }),
    payments: (paymentsRes.data ?? []).map((pay) => ({
      id: String(pay.id),
      provider: String(pay.provider),
      kind: String(pay.kind),
      amountFormatted: formatMoney(
        parseDbTiyin(pay.amount_tiyin as string | number | null),
      ),
      state: String(pay.state),
      createdAt: String(pay.created_at),
      paidAt: pay.paid_at ? String(pay.paid_at) : null,
      expiresAt: pay.expires_at ? String(pay.expires_at) : null,
    })),
    outbox: (outboxRes.data ?? []).map((row) => ({
      id: Number(row.id),
      topic: String(row.topic),
      status: String(row.status),
      attempts: Number(row.attempts),
      lastError: sanitizeAdminError(
        row.last_error ? String(row.last_error) : null,
      ),
      createdAt: String(row.created_at),
    })),
    capiEvents: (capiRes.data ?? []).map((row) => ({
      id: String(row.id),
      eventName: String(row.event_name),
      status: String(row.status),
      sentAt: row.sent_at ? String(row.sent_at) : null,
      fbtraceId: row.fbtrace_id ? String(row.fbtrace_id) : null,
      eventTime: String(row.event_time),
    })),
    pochtaShipment: pochtaShipRes.data
      ? {
          id: String(pochtaShipRes.data.id),
          orderId: String(pochtaShipRes.data.order_id),
          seq: Number(pochtaShipRes.data.seq),
          attemptNo: Number(pochtaShipRes.data.attempt_no),
          externalRef: String(pochtaShipRes.data.external_ref),
          tracking: pochtaShipRes.data.tracking
            ? String(pochtaShipRes.data.tracking)
            : null,
          trackingUrl: pochtaShipRes.data.tracking_url
            ? String(pochtaShipRes.data.tracking_url)
            : null,
          state: String(pochtaShipRes.data.state) as PochtaShipmentState,
          pochtaStatus: pochtaShipRes.data.pochta_status
            ? String(pochtaShipRes.data.pochta_status)
            : null,
          isTest: Boolean(pochtaShipRes.data.is_test),
          errorCode: pochtaShipRes.data.error_code
            ? String(pochtaShipRes.data.error_code)
            : null,
          lastSyncedAt: pochtaShipRes.data.last_synced_at
            ? String(pochtaShipRes.data.last_synced_at)
            : null,
          remoteUpdatedAt: pochtaShipRes.data.remote_updated_at
            ? String(pochtaShipRes.data.remote_updated_at)
            : null,
          createdAt: String(pochtaShipRes.data.created_at),
          updatedAt: String(pochtaShipRes.data.updated_at),
        }
      : null,
    agentCall: agentCallRes.data
      ? {
          id: String(agentCallRes.data.id),
          kind: String(agentCallRes.data.kind),
          attempt: Number(agentCallRes.data.attempt),
          state: String(agentCallRes.data.state),
          endReason: agentCallRes.data.end_reason
            ? String(agentCallRes.data.end_reason)
            : null,
          outcome: agentCallRes.data.outcome
            ? String(agentCallRes.data.outcome)
            : null,
          errorCode: agentCallRes.data.error_code
            ? String(agentCallRes.data.error_code)
            : null,
          durationSeconds:
            agentCallRes.data.duration_seconds != null
              ? Number(agentCallRes.data.duration_seconds)
              : null,
          decision: agentCallRes.data.decision
            ? String(agentCallRes.data.decision)
            : null,
          heardAddress:
            !isErasedPhone(String(orderRow.customer_phone)) &&
            agentCallRes.data.heard_address
              ? String(agentCallRes.data.heard_address)
              : null,
          heardNote:
            !isErasedPhone(String(orderRow.customer_phone)) &&
            agentCallRes.data.heard_note
              ? String(agentCallRes.data.heard_note)
              : null,
          callbackText:
            !isErasedPhone(String(orderRow.customer_phone)) &&
            agentCallRes.data.callback_text
              ? String(agentCallRes.data.callback_text)
              : null,
        }
      : null,
  };
}

export interface AdminSellerItem {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  telegramConnected: boolean;
  hasConnectCode: boolean;
  meta: {
    pixelId: string | null;
    status: string | null;
    currency: string | null;
    usdRateUzs: number | null;
    hasToken: boolean;
  };
  atmos: {
    status: string | null;
    testMode: boolean | null;
  };
  funnels: Array<{
    id: string;
    slug: string;
    status: string;
    priceFormatted: string;
    leads7d: number;
    offers: Array<{
      id: string;
      title: string;
      quantity: number;
      priceFormatted: string;
      isDefault: boolean;
    }>;
  }>;
}

/**
 * /admin/sellers — sotuvchilar, integratsiya holatlari va voronkalar.
 * Vault'ga HECH QACHON murojaat qilmaydi; chat_id / connect_code / secret_id chiqarilmaydi.
 * 7 kunlik lidlar soni har bir voronka uchun select("id", { count: "exact", head: true }) bilan olinadi.
 */
export async function getAdminSellers(
  dbOverride?: SupabaseClient,
  now = new Date(),
): Promise<AdminSellerItem[]> {
  const hasDbEnv =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());

  if (!dbOverride && !hasDbEnv) {
    if (isE2EFixturesEnabled()) {
      const fixture = getE2EFixtureFunnel("test");
      if (fixture) {
        return [
          {
            id: fixture.workspace.id,
            name: fixture.workspace.name,
            slug: fixture.workspace.slug,
            createdAt: "2026-12-13T00:00:00.000Z",
            telegramConnected: false,
            hasConnectCode: true,
            meta: {
              pixelId: fixture.workspace.metaPixelId,
              status: "connected",
              currency: "UZS",
              usdRateUzs: null,
              hasToken: true,
            },
            atmos: {
              status: null,
              testMode: null,
            },
            funnels: [
              {
                id: fixture.id,
                slug: fixture.slug,
                status: "active",
                priceFormatted: formatMoney(parseDbTiyin(fixture.priceTiyin)),
                leads7d: 0,
                offers: fixture.offers.map((o) => ({
                  id: o.id,
                  title: o.title,
                  quantity: o.quantity,
                  priceFormatted: formatMoney(parseDbTiyin(o.priceTiyin)),
                  isDefault: o.isDefault,
                })),
              },
            ],
          },
        ];
      }
    }
  }

  const db = dbOverride ?? adminDb();
  const sevenDaysFromIso = getTashkentPeriodStartIso("7d", now);

  const [wsRes, intRes, funnelsRes, offersRes] = await Promise.all([
    db
      .from("workspaces")
      .select(
        "id, name, slug, created_at, telegram_chat_id, telegram_connect_code, meta_pixel_id",
      )
      .order("created_at", { ascending: true }),
    db
      .from("integrations")
      .select("workspace_id, provider, status, config, secret_id"),
    db
      .from("funnels")
      .select("id, workspace_id, slug, status, price_tiyin")
      .order("created_at", { ascending: true }),
    db
      .from("funnel_offers")
      .select("id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort")
      .order("sort", { ascending: true }),
  ]);

  if (wsRes.error) throw new Error(wsRes.error.message);
  if (intRes.error) throw new Error(intRes.error.message);
  if (funnelsRes.error) throw new Error(funnelsRes.error.message);
  if (offersRes.error) throw new Error(offersRes.error.message);

  const funnels = funnelsRes.data ?? [];
  const leadCountsEntries = await Promise.all(
    funnels.map(async (funnel) => {
      const funnelId = String(funnel.id);
      const workspaceId = String(funnel.workspace_id);
      const leads7d = await countHead(
        db
          .from("orders")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId)
          .eq("funnel_id", funnelId)
          .gte("created_at", sevenDaysFromIso),
      );
      return [funnelId, leads7d] as const;
    }),
  );
  const leadsByFunnel = new Map<string, number>(leadCountsEntries);

  const offersByFunnel = new Map<string, AdminSellerItem["funnels"][number]["offers"]>();
  for (const offer of offersRes.data ?? []) {
    const fId = String(offer.funnel_id);
    const list = offersByFunnel.get(fId) ?? [];
    list.push({
      id: String(offer.id),
      title: String(offer.title),
      quantity: Number(offer.quantity),
      priceFormatted: formatMoney(
        parseDbTiyin(offer.price_tiyin as string | number | null),
      ),
      isDefault: Boolean(offer.is_default),
    });
    offersByFunnel.set(fId, list);
  }

  const integrationsByWs = new Map<
    string,
    {
      meta?: { status: string; config: Record<string, unknown>; hasToken: boolean };
      atmos?: { status: string; config: Record<string, unknown> };
    }
  >();

  for (const row of intRes.data ?? []) {
    const wsId = String(row.workspace_id);
    const current = integrationsByWs.get(wsId) ?? {};
    const cfg =
      row.config && typeof row.config === "object"
        ? (row.config as Record<string, unknown>)
        : {};
    if (row.provider === "meta_capi") {
      current.meta = {
        status: String(row.status),
        config: cfg,
        hasToken: row.secret_id !== null && row.secret_id !== undefined,
      };
    } else if (row.provider === "atmos") {
      current.atmos = {
        status: String(row.status),
        config: cfg,
      };
    }
    integrationsByWs.set(wsId, current);
  }

  const funnelsByWs = new Map<string, AdminSellerItem["funnels"]>();
  for (const funnel of funnels) {
    const wsId = String(funnel.workspace_id);
    const funnelId = String(funnel.id);
    const list = funnelsByWs.get(wsId) ?? [];
    list.push({
      id: funnelId,
      slug: String(funnel.slug),
      status: String(funnel.status),
      priceFormatted: formatMoney(
        parseDbTiyin(funnel.price_tiyin as string | number | null),
      ),
      leads7d: leadsByFunnel.get(funnelId) ?? 0,
      offers: offersByFunnel.get(funnelId) ?? [],
    });
    funnelsByWs.set(wsId, list);
  }

  return (wsRes.data ?? []).map((ws) => {
    const wsId = String(ws.id);
    const ints = integrationsByWs.get(wsId);
    const metaCfg = ints?.meta?.config ?? {};
    const atmosCfg = ints?.atmos?.config ?? {};
    const currency =
      typeof metaCfg.currency === "string" ? metaCfg.currency : null;
    const rawRate = metaCfg.usd_rate_uzs;
    const usdRateUzs =
      typeof rawRate === "number" && Number.isFinite(rawRate) ? rawRate : null;

    return {
      id: wsId,
      name: String(ws.name),
      slug: String(ws.slug),
      createdAt: String(ws.created_at),
      telegramConnected:
        ws.telegram_chat_id !== null && ws.telegram_chat_id !== undefined,
      hasConnectCode: Boolean(ws.telegram_connect_code),
      meta: {
        pixelId: ws.meta_pixel_id ? String(ws.meta_pixel_id) : null,
        status: ints?.meta?.status ?? null,
        currency,
        usdRateUzs,
        hasToken: ints?.meta?.hasToken ?? false,
      },
      atmos: {
        status: ints?.atmos?.status ?? null,
        testMode:
          typeof atmosCfg.test_mode === "boolean" ? atmosCfg.test_mode : null,
      },
      funnels: funnelsByWs.get(wsId) ?? [],
    };
  });
}

export interface OpsHeartbeatItem {
  job: OpsHeartbeatJob;
  lastStatus: OpsHeartbeatStatus | null;
  lastRunId: string | null;
  lastReportedAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  maxHours: number;
  healthState: OpsHeartbeatHealthState;
}

export interface AdminHealthData {
  apiHealth: {
    status: 200 | 503;
    body: HealthPayload;
  };
  outboxSummary: Array<{
    topic: string;
    status: string;
    rowCount: number;
    oldestPendingAgeSec: number | null;
  }>;
  deadOutbox: Array<{
    id: number;
    topic: string;
    orderNumber: number | null;
    attempts: number;
    lastError: string | null;
    createdAt: string;
  }>;
  capi7d: {
    sent: number;
    failed: number;
    skipped: number;
  };
  capiFailed: Array<{
    id: string;
    orderNumber: number | null;
    eventName: string;
    eventTime: string;
    fbtraceId: string | null;
  }>;
  webhookLogs: Array<{
    id: number;
    provider: string;
    signatureOk: boolean | null;
    error: string | null;
    receivedAt: string;
  }>;
  opsConnected: boolean;
  telegramBotUsername: string | null;
  opsHeartbeats: {
    ok: boolean;
    secretConfigured: boolean;
    items: OpsHeartbeatItem[];
  };
  dataHygiene: DataHygieneHealth;
  leadGuard: LeadGuardSummary;
  pochtaDistricts: {
    syncedTotal: number;
    unmatched: Array<{ region: string; district: string }>;
  };
}

export interface DataHygieneHealth {
  ok: boolean;
  databaseMb: number;
  quotaMb: number;
  dbSizeState: DbSizeHealthState;
  topTables: Array<{ name: string; sizeMb: number }>;
  retentionLastRunAt: string | null;
  retentionStale: boolean;
  retentionResult: {
    ordersScrubbed: number;
    webhookLogsDeleted: number;
    visitsDeleted: number;
  } | null;
}

function bytesToMb(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round((n / (1024 * 1024)) * 10) / 10;
}

async function loadDataHygieneSafe(
  db: SupabaseClient,
  nowMs: number,
): Promise<DataHygieneHealth> {
  const fallback: DataHygieneHealth = {
    ok: false,
    databaseMb: 0,
    quotaMb: DB_QUOTA_MB,
    dbSizeState: "ok",
    topTables: [],
    retentionLastRunAt: null,
    retentionStale: true,
    retentionResult: null,
  };

  try {
    const [sizeRes, psRes] = await Promise.all([
      db.rpc("db_size_report"),
      db
        .from("platform_settings")
        .select("retention_last_run_at, retention_last_result")
        .eq("id", 1)
        .maybeSingle(),
    ]);

    if (sizeRes.error || psRes.error) {
      return fallback;
    }

    const report =
      sizeRes.data && typeof sizeRes.data === "object" && !Array.isArray(sizeRes.data)
        ? (sizeRes.data as Record<string, unknown>)
        : null;
    if (!report) {
      return fallback;
    }

    const databaseMb = bytesToMb(report.database_bytes);
    const rawTables = Array.isArray(report.tables) ? report.tables : [];
    const topTables = rawTables
      .filter(
        (t): t is Record<string, unknown> =>
          Boolean(t && typeof t === "object" && !Array.isArray(t)),
      )
      .slice(0, 8)
      .map((t) => ({
        name: String(t.name ?? ""),
        sizeMb: bytesToMb(t.bytes),
      }));

    const retentionLastRunAt =
      psRes.data?.retention_last_run_at != null
        ? String(psRes.data.retention_last_run_at)
        : null;

    const rawResult = psRes.data?.retention_last_result;
    const resultObj =
      rawResult && typeof rawResult === "object" && !Array.isArray(rawResult)
        ? (rawResult as Record<string, unknown>)
        : null;

    const retentionResult = resultObj
      ? {
          ordersScrubbed: Number(resultObj.orders_scrubbed ?? 0),
          webhookLogsDeleted: Number(resultObj.webhook_logs_deleted ?? 0),
          visitsDeleted: Number(resultObj.visits_deleted ?? 0),
        }
      : null;

    return {
      ok: true,
      databaseMb,
      quotaMb: DB_QUOTA_MB,
      dbSizeState: evaluateDbSizeStatus(databaseMb),
      topTables,
      retentionLastRunAt,
      retentionStale: isRetentionStale(retentionLastRunAt, nowMs),
      retentionResult,
    };
  } catch {
    return fallback;
  }
}

function buildHeartbeatItems(
  rows: Array<Record<string, unknown>>,
  nowMs: number,
): OpsHeartbeatItem[] {
  const byJob = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (typeof row.job === "string") {
      byJob.set(row.job, row);
    }
  }

  return OPS_HEARTBEAT_JOBS.map((job) => {
    const row = byJob.get(job);
    const maxHours = HEARTBEAT_MAX_HOURS[job];
    if (!row) {
      return {
        job,
        lastStatus: null,
        lastRunId: null,
        lastReportedAt: null,
        lastSuccessAt: null,
        lastFailureAt: null,
        maxHours,
        healthState: evaluateHeartbeatStatus(null, maxHours, nowMs),
      };
    }

    const lastStatus: OpsHeartbeatStatus | null =
      row.last_status === "success" || row.last_status === "failure"
        ? row.last_status
        : null;
    const lastSuccessAt =
      row.last_success_at != null ? String(row.last_success_at) : null;
    const lastFailureAt =
      row.last_failure_at != null ? String(row.last_failure_at) : null;
    const lastReportedAt =
      row.last_reported_at != null ? String(row.last_reported_at) : null;
    const lastRunId =
      row.last_run_id != null ? String(row.last_run_id) : null;

    return {
      job,
      lastStatus,
      lastRunId,
      lastReportedAt,
      lastSuccessAt,
      lastFailureAt,
      maxHours,
      healthState: lastStatus
        ? evaluateHeartbeatStatus({ lastStatus, lastSuccessAt }, maxHours, nowMs)
        : "missing",
    };
  });
}

async function loadOpsHeartbeatsSafe(
  db: SupabaseClient,
  nowMs: number,
  secretConfigured: boolean,
): Promise<AdminHealthData["opsHeartbeats"]> {
  try {
    const { data, error } = await db
      .from("ops_heartbeats")
      .select(
        "job, last_status, last_run_id, last_reported_at, last_success_at, last_failure_at",
      );
    if (error) {
      return { ok: false, secretConfigured, items: [] };
    }
    return {
      ok: true,
      secretConfigured,
      items: buildHeartbeatItems(
        Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [],
        nowMs,
      ),
    };
  } catch {
    return { ok: false, secretConfigured, items: [] };
  }
}

async function loadLeadGuardSafe(
  db: SupabaseClient,
  nowMs: number,
): Promise<LeadGuardSummary> {
  try {
    const { data, error } = await db
      .from("webhook_logs")
      .select("error, received_at")
      .eq("provider", LEAD_GUARD_PROVIDER)
      .gte("received_at", new Date(nowMs - 7 * 24 * 3600 * 1000).toISOString())
      .order("received_at", { ascending: false })
      .limit(1000);
    if (error) return { ...summarizeLeadGuard([], nowMs), ok: false };
    return summarizeLeadGuard(data ?? [], nowMs);
  } catch {
    return { ...summarizeLeadGuard([], nowMs), ok: false };
  }
}

export async function getAdminHealth(
  dbOverride?: SupabaseClient,
  now = new Date(),
): Promise<AdminHealthData> {
  const hasDbEnv =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const botUsername = process.env.TELEGRAM_BOT_USERNAME?.trim() || null;
  const heartbeatSecretConfigured = Boolean(
    process.env.OPS_HEARTBEAT_SECRET?.trim(),
  );

  if (!dbOverride && !hasDbEnv && isE2EFixturesEnabled()) {
    return {
      apiHealth: {
        status: 200,
        body: {
          ok: true,
          db: "ok",
          schema: {
            expected: EXPECTED_SCHEMA_VERSION,
            db: EXPECTED_SCHEMA_VERSION,
            ok: true,
          },
          version: "e2e",
          time: now.toISOString(),
        },
      },
      outboxSummary: [],
      deadOutbox: [],
      capi7d: { sent: 0, failed: 0, skipped: 0 },
      capiFailed: [],
      webhookLogs: [],
      opsConnected: false,
      telegramBotUsername: botUsername,
      opsHeartbeats: {
        ok: true,
        secretConfigured: heartbeatSecretConfigured,
        items: buildHeartbeatItems([], now.getTime()),
      },
      dataHygiene: {
        ok: true,
        databaseMb: 24.5,
        quotaMb: DB_QUOTA_MB,
        dbSizeState: evaluateDbSizeStatus(24.5),
        topTables: [
          { name: "orders", sizeMb: 1.2 },
          { name: "outbox", sizeMb: 0.8 },
        ],
        retentionLastRunAt: now.toISOString(),
        retentionStale: false,
        retentionResult: {
          ordersScrubbed: 0,
          webhookLogsDeleted: 0,
          visitsDeleted: 0,
        },
      },
      leadGuard: summarizeLeadGuard([], now.getTime()),
      pochtaDistricts: {
        syncedTotal: 0,
        unmatched: [],
      },
    };
  }

  const db = dbOverride ?? adminDb();
  const sevenDaysFromIso = getTashkentPeriodStartIso("7d", now);

  const [
    apiHealth,
    outboxRpc,
    deadOutboxRes,
    capiSent,
    capiFailedCount,
    capiSkipped,
    capiFailedRes,
    webhooksRes,
    opsRes,
    opsHeartbeats,
    dataHygiene,
    pochtaDistrictsRes,
    leadGuard,
  ] = await Promise.all([
    getHealthStatus(),
    db.rpc("outbox_status_summary"),
    db
      .from("outbox")
      .select("id, topic, order_id, attempts, last_error, created_at")
      .eq("status", "dead")
      .order("created_at", { ascending: false })
      .limit(20),
    countHead(
      db
        .from("capi_events")
        .select("id", { count: "exact", head: true })
        .gte("event_time", sevenDaysFromIso)
        .eq("status", "sent"),
    ),
    countHead(
      db
        .from("capi_events")
        .select("id", { count: "exact", head: true })
        .gte("event_time", sevenDaysFromIso)
        .eq("status", "failed"),
    ),
    countHead(
      db
        .from("capi_events")
        .select("id", { count: "exact", head: true })
        .gte("event_time", sevenDaysFromIso)
        .eq("status", "skipped"),
    ),
    db
      .from("capi_events")
      .select("id, order_id, event_name, event_time, fbtrace_id")
      .eq("status", "failed")
      .order("event_time", { ascending: false })
      .limit(20),
    db
      .from("webhook_logs")
      .select("id, provider, signature_ok, error, received_at")
      .order("received_at", { ascending: false })
      .limit(20),
    db
      .from("platform_settings")
      .select("ops_chat_id")
      .eq("id", 1)
      .maybeSingle(),
    loadOpsHeartbeatsSafe(db, now.getTime(), heartbeatSecretConfigured),
    loadDataHygieneSafe(db, now.getTime()),
    db
      .from("pochta_districts")
      .select("id, region_id, region_name, name_uz, kind, soato, active"),
    loadLeadGuardSafe(db, now.getTime()),
  ]);

  if (outboxRpc.error) throw new Error(outboxRpc.error.message);
  if (deadOutboxRes.error) throw new Error(deadOutboxRes.error.message);
  if (capiFailedRes.error) throw new Error(capiFailedRes.error.message);
  if (webhooksRes.error) throw new Error(webhooksRes.error.message);
  if (pochtaDistrictsRes.error) throw new Error(pochtaDistrictsRes.error.message);

  const orderIds = new Set<string>();
  for (const row of deadOutboxRes.data ?? []) {
    if (row.order_id) orderIds.add(String(row.order_id));
  }
  for (const row of capiFailedRes.data ?? []) {
    if (row.order_id) orderIds.add(String(row.order_id));
  }

  const orderNumberById = new Map<string, number>();
  if (orderIds.size > 0) {
    const { data: orderNums, error: numErr } = await db
      .from("orders")
      .select("id, number")
      .in("id", [...orderIds]);
    if (numErr) throw new Error(numErr.message);
    for (const row of orderNums ?? []) {
      orderNumberById.set(String(row.id), Number(row.number));
    }
  }

  const outboxRows = Array.isArray(outboxRpc.data)
    ? (outboxRpc.data as Array<Record<string, unknown>>)
    : [];

  return {
    apiHealth,
    outboxSummary: outboxRows.map((row) => ({
      topic: String(row.topic),
      status: String(row.status),
      rowCount: Number(row.row_count ?? 0),
      oldestPendingAgeSec:
        row.oldest_pending_age_sec !== null &&
        row.oldest_pending_age_sec !== undefined
          ? Number(row.oldest_pending_age_sec)
          : null,
    })),
    deadOutbox: (deadOutboxRes.data ?? []).map((row) => ({
      id: Number(row.id),
      topic: String(row.topic),
      orderNumber: row.order_id
        ? (orderNumberById.get(String(row.order_id)) ?? null)
        : null,
      attempts: Number(row.attempts),
      lastError: sanitizeAdminError(
        row.last_error ? String(row.last_error) : null,
      ),
      createdAt: String(row.created_at),
    })),
    capi7d: {
      sent: capiSent,
      failed: capiFailedCount,
      skipped: capiSkipped,
    },
    capiFailed: (capiFailedRes.data ?? []).map((row) => ({
      id: String(row.id),
      orderNumber: row.order_id
        ? (orderNumberById.get(String(row.order_id)) ?? null)
        : null,
      eventName: String(row.event_name),
      eventTime: String(row.event_time),
      fbtraceId: row.fbtrace_id ? String(row.fbtrace_id) : null,
    })),
    webhookLogs: (webhooksRes.data ?? []).map((row) => ({
      id: Number(row.id),
      provider: String(row.provider),
      signatureOk:
        typeof row.signature_ok === "boolean" ? row.signature_ok : null,
      error: sanitizeAdminError(row.error ? String(row.error) : null),
      receivedAt: String(row.received_at),
    })),
    opsConnected: Boolean(opsRes.data?.ops_chat_id),
    telegramBotUsername: botUsername,
    opsHeartbeats,
    dataHygiene,
    leadGuard,
    pochtaDistricts: (() => {
      const rows = (pochtaDistrictsRes.data ?? []) as PochtaDistrictRow[];
      if (rows.length === 0) {
        return { syncedTotal: 0, unmatched: [] };
      }
      return {
        syncedTotal: rows.length,
        unmatched: findUnmatchedSelleraDistricts(rows),
      };
    })(),
  };
}

export interface AdminAuditLogItem {
  id: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminSellerDetailData {
  workspace: {
    id: string;
    name: string;
    slug: string;
    updatedAt: string;
    telegramChatId: string | null;
    telegramConnectCode: string | null;
    metaPixelId: string | null;
    createdAt: string;
  };
  telegramBotUsername: string | null;
  activeFunnelsCount: number;
  pendingTelegramCount: number;
  meta: {
    pixelId: string | null;
    currency: "UZS" | "USD" | null;
    usdRateUzs: number | null;
    hasCapiToken: boolean;
    status: string | null;
  };
  atmos: {
    status: string;
    testMode: boolean;
    storeIdLast4: string | null;
  };
  crmWebhook: {
    status: string;
    domain: string | null;
  };
  osonPochta: {
    visibleState:
      | "not_connected"
      | "verifying_key"
      | "waiting_webhook_secret"
      | "connected"
      | "error"
      | "disabled";
    testMode: boolean;
    autoDeliver: boolean;
    unitWeightG: number | null;
    lastWebhookAt: string | null;
  };
  gapi: GapiAdminSnapshot;
  products: {
    id: string;
    name: string;
    mxikCode: string | null;
    createdAt: string;
  }[];
  funnels: {
    id: string;
    slug: string;
    status: FunnelStatus;
    productId: string | null;
    priceFormatted: string;
    oldPriceFormatted: string | null;
    deliveryFeeFormatted: string;
    leads7d: number;
    offers: {
      id: string;
      title: string;
      quantity: number;
      priceFormatted: string;
      isDefault: boolean;
    }[];
  }[];
  auditLog: AdminAuditLogItem[];
  members: {
    userId: string;
    email: string;
    mustChangePassword: boolean;
    createdAt: string;
  }[];
}

export async function getAdminSellerDetail(
  slug: string,
  dbOverride?: SupabaseClient,
): Promise<AdminSellerDetailData | null> {
  const hasDbEnv =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());

  if (!dbOverride && !hasDbEnv) {
    if (isE2EFixturesEnabled()) {
      const fixture = getE2EFixtureFunnel(slug);
      if (fixture) {
        return {
          workspace: {
            id: fixture.workspace.id,
            name: fixture.workspace.name,
            slug: fixture.workspace.slug,
            updatedAt: "2026-12-13T00:00:00.000Z",
            telegramChatId: null,
            telegramConnectCode: "E2E_TG_CODE",
            metaPixelId: fixture.workspace.metaPixelId,
            createdAt: "2026-12-13T00:00:00.000Z",
          },
          telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME?.trim() || null,
          activeFunnelsCount: 1,
          pendingTelegramCount: 0,
          meta: {
            pixelId: fixture.workspace.metaPixelId,
            currency: "UZS",
            usdRateUzs: null,
            hasCapiToken: true,
            status: "connected",
          },
          atmos: {
            status: "not_connected",
            testMode: false,
            storeIdLast4: null,
          },
          crmWebhook: {
            status: "not_connected",
            domain: null,
          },
          osonPochta: {
            visibleState: "not_connected",
            testMode: true,
            autoDeliver: false,
            unitWeightG: null,
            lastWebhookAt: null,
          },
          gapi: {
            configured: true,
            status: "connected",
            lastError: null,
            lineId: "line-e2e-1",
            lineNumber: "+998 71 200 00 01",
            availableLines: [
              {
                id: "line-e2e-1",
                number: "+998 71 200 00 01",
                registration: "verified",
              },
              {
                id: "line-e2e-2",
                number: "+998 71 200 00 02",
                registration: null,
              },
            ],
            agentId: "agent-e2e-1",
            agentVersion: AGENT_VERSION,
            currentAgentVersion: AGENT_VERSION,
            promptOutdated: false,
            verifiedAt: "2026-12-24T05:00:00.000Z",
            lastTestOkAt: "2026-12-24T05:10:00.000Z",
            autoAbandoned: false,
            autoCod: false,
            dailyCallLimit: 30,
            todayStats: {
              calls: 2,
              durationMinutes: 1.5,
              chargedG: 5.2,
            },
            lastTestCall: {
              id: "call-e2e-test-1",
              state: "ended",
              endReason: "agent_hung_up",
              errorCode: null,
              durationSeconds: 42,
              decision: "confirmed",
              heardAddress: "Chilonzor 5-kvartal, 12-uy",
              heardNote: null,
              callbackText: null,
              createdAt: "2026-12-24T05:10:00.000Z",
            },
          },
          products: [
            {
              id: fixture.product.id,
              name: fixture.product.name,
              mxikCode: null,
              createdAt: "2026-12-13T00:00:00.000Z",
            },
          ],
          funnels: [
            {
              id: fixture.id,
              slug: fixture.slug,
              status: "active",
              productId: fixture.product.id,
              priceFormatted: formatMoney(parseDbTiyin(fixture.priceTiyin)),
              oldPriceFormatted: fixture.oldPriceTiyin
                ? formatMoney(parseDbTiyin(fixture.oldPriceTiyin))
                : null,
              deliveryFeeFormatted: formatMoney(
                parseDbTiyin(fixture.deliveryFeeTiyin),
              ),
              leads7d: 0,
              offers: fixture.offers.map((o) => ({
                id: o.id,
                title: o.title,
                quantity: o.quantity,
                priceFormatted: formatMoney(parseDbTiyin(o.priceTiyin)),
                isDefault: o.isDefault,
              })),
            },
          ],
          auditLog: [],
          members: [],
        };
      }
    }
    return null;
  }

  const db = dbOverride ?? adminDb();

  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select(
      "id, name, slug, updated_at, telegram_chat_id, telegram_connect_code, meta_pixel_id, created_at",
    )
    .eq("slug", slug)
    .maybeSingle();

  if (wsErr) throw new Error(wsErr.message);
  if (!ws) {
    if (!dbOverride && isE2EFixturesEnabled()) {
      const fixture = getE2EFixtureFunnel(slug);
      if (fixture) {
        return getAdminSellerDetail(slug);
      }
    }
    return null;
  }

  const workspaceId = String(ws.id);
  const sevenDaysAgoIso = getTashkentPeriodStartIso("7d");

  const [productsRes, funnelsRes, offersRes, auditRes, intRes, membersRes, pendingTgRes, agentTodayRes, agentTestRes] =
    await Promise.all([
      db
        .from("products")
        .select("id, name, mxik_code, created_at")
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false }),
      db
        .from("funnels")
        .select(
          "id, slug, status, product_id, price_tiyin, old_price_tiyin, delivery_fee_tiyin, created_at",
        )
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false }),
      db
        .from("funnel_offers")
        .select("id, funnel_id, title, quantity, price_tiyin, is_default, sort")
        .eq("workspace_id", workspaceId)
        .order("sort", { ascending: true }),
      db
        .from("admin_audit_log")
        .select(
          "id, actor_email, action, entity_type, entity_id, before, after, created_at",
        )
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false })
        .limit(20),
      db
        .from("integrations")
        .select("provider, status, config, secret_id, last_error")
        .eq("workspace_id", workspaceId)
        .in("provider", ["meta_capi", "atmos", "crm_webhook", "oson_pochta", "gapi"]),
      db
        .from("workspace_members")
        .select("user_id, email, must_change_password, created_at")
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false }),
      countHead(
        db
          .from("outbox")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId)
          .eq("topic", "telegram.send")
          .eq("status", "pending"),
      ),
      db
        .from("agent_calls")
        .select("state, duration_seconds, charged_g")
        .eq("workspace_id", workspaceId)
        .in("kind", ["abandoned", "cod"])
        .gte("created_at", getTashkentPeriodStartIso("today")),
      db
        .from("agent_calls")
        .select(
          "id, state, end_reason, error_code, duration_seconds, decision, heard_address, heard_note, callback_text, created_at",
        )
        .eq("workspace_id", workspaceId)
        .eq("kind", "test")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  if (productsRes.error) throw new Error(productsRes.error.message);
  if (funnelsRes.error) throw new Error(funnelsRes.error.message);
  if (offersRes.error) throw new Error(offersRes.error.message);
  if (auditRes.error) throw new Error(auditRes.error.message);
  if (intRes.error) throw new Error(intRes.error.message);

  let metaRow: {
    status: string;
    config: Record<string, unknown>;
    hasToken: boolean;
  } | null = null;
  let atmosRow: {
    status: string;
    config: Record<string, unknown>;
  } | null = null;
  let crmWebhookRow: {
    status: string;
    config: Record<string, unknown>;
  } | null = null;
  let osonPochtaRow: {
    status: string;
    config: Record<string, unknown>;
    hasSecret: boolean;
  } | null = null;
  let gapiRow: {
    status: string;
    config: Record<string, unknown>;
    lastError: string | null;
  } | null = null;

  for (const row of intRes.data ?? []) {
    const cfg =
      row.config && typeof row.config === "object"
        ? (row.config as Record<string, unknown>)
        : {};
    if (row.provider === "meta_capi") {
      metaRow = {
        status: String(row.status),
        config: cfg,
        hasToken: row.secret_id !== null && row.secret_id !== undefined,
      };
    } else if (row.provider === "atmos") {
      atmosRow = {
        status: String(row.status),
        config: cfg,
      };
    } else if (row.provider === "crm_webhook") {
      crmWebhookRow = {
        status: String(row.status),
        config: cfg,
      };
    } else if (row.provider === "oson_pochta") {
      osonPochtaRow = {
        status: String(row.status),
        config: cfg,
        hasSecret: row.secret_id !== null && row.secret_id !== undefined,
      };
    } else if (row.provider === "gapi") {
      gapiRow = {
        status: String(row.status),
        config: cfg,
        lastError: row.last_error ? String(row.last_error) : null,
      };
    }
  }

  const metaCurrency =
    metaRow?.config.currency === "USD" || metaRow?.config.currency === "UZS"
      ? metaRow.config.currency
      : null;
  const rawUsdRate = metaRow?.config.usd_rate_uzs;
  const metaUsdRate =
    typeof rawUsdRate === "number" && Number.isFinite(rawUsdRate) && rawUsdRate > 0
      ? rawUsdRate
      : null;

  const rawStoreId = atmosRow?.config.store_id;
  const storeIdTrimmed =
    typeof rawStoreId === "string" || typeof rawStoreId === "number"
      ? String(rawStoreId).trim()
      : "";
  const storeIdLast4 = storeIdTrimmed ? storeIdTrimmed.slice(-4) : null;

  const funnelRows = funnelsRes.data ?? [];
  const leadsCounts = await Promise.all(
    funnelRows.map(async (f) => {
      const fId = String(f.id);
      const count = await countHead(
        db
          .from("orders")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId)
          .eq("funnel_id", fId)
          .gte("created_at", sevenDaysAgoIso),
      );
      return [fId, count] as const;
    }),
  );
  const leadsByFunnel = new Map<string, number>(leadsCounts);

  const offersByFunnel = new Map<
    string,
    AdminSellerDetailData["funnels"][number]["offers"]
  >();
  for (const offer of offersRes.data ?? []) {
    const fId = String(offer.funnel_id);
    const list = offersByFunnel.get(fId) ?? [];
    list.push({
      id: String(offer.id),
      title: String(offer.title),
      quantity: Number(offer.quantity),
      priceFormatted: formatMoney(
        parseDbTiyin(offer.price_tiyin as string | number | null),
      ),
      isDefault: Boolean(offer.is_default),
    });
    offersByFunnel.set(fId, list);
  }

  return {
    workspace: {
      id: workspaceId,
      name: String(ws.name),
      slug: String(ws.slug),
      updatedAt: String(ws.updated_at),
      telegramChatId: ws.telegram_chat_id ? String(ws.telegram_chat_id) : null,
      telegramConnectCode: ws.telegram_connect_code
        ? String(ws.telegram_connect_code)
        : null,
      metaPixelId: ws.meta_pixel_id ? String(ws.meta_pixel_id) : null,
      createdAt: String(ws.created_at),
    },
    telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME?.trim() || null,
    activeFunnelsCount: funnelRows.filter((f) => String(f.status) === "active")
      .length,
    pendingTelegramCount: pendingTgRes,
    meta: {
      pixelId: ws.meta_pixel_id ? String(ws.meta_pixel_id) : null,
      currency: metaCurrency,
      usdRateUzs: metaUsdRate,
      hasCapiToken: metaRow?.hasToken ?? false,
      status: metaRow?.status ?? null,
    },
    atmos: {
      status: atmosRow?.status ?? "not_connected",
      testMode: Boolean(atmosRow?.config.test_mode),
      storeIdLast4,
    },
    crmWebhook: {
      status: crmWebhookRow?.status ?? "not_connected",
      domain: maskCrmUrlDomain(
        typeof crmWebhookRow?.config.url === "string"
          ? crmWebhookRow.config.url
          : null,
      ),
    },
    osonPochta: (() => {
      if (!osonPochtaRow) {
        return {
          visibleState: "not_connected" as const,
          testMode: true,
          autoDeliver: false,
          unitWeightG: null,
          lastWebhookAt: null,
        };
      }
      const cfg = osonPochtaRow.config;
      const rawWeight = cfg.unit_weight_g;
      const unitWeightG =
        typeof rawWeight === "number" && Number.isInteger(rawWeight) && rawWeight > 0
          ? rawWeight
          : null;
      const lastWebhookAt =
        typeof cfg.last_webhook_at === "string" && cfg.last_webhook_at.trim()
          ? cfg.last_webhook_at.trim()
          : null;
      const testMode = cfg.test_mode !== false;
      const autoDeliver = cfg.auto_deliver === true;
      if (osonPochtaRow.status === "disabled") {
        return {
          visibleState: "disabled" as const,
          testMode,
          autoDeliver,
          unitWeightG,
          lastWebhookAt,
        };
      }
      const state = computeOsonPochtaVisibleState({
        status: osonPochtaRow.status,
        hasSecretId: osonPochtaRow.hasSecret,
        hasApiKey: osonPochtaRow.hasSecret && cfg.has_api_key === true,
        keyVerifiedAt:
          typeof cfg.key_verified_at === "string" ? cfg.key_verified_at : null,
        hasWebhookSecret:
          osonPochtaRow.hasSecret && cfg.has_webhook_secret === true,
      });
      return {
        visibleState: state === "disconnected" ? "not_connected" : state,
        testMode,
        autoDeliver,
        unitWeightG,
        lastWebhookAt,
      };
    })(),
    gapi: ((): GapiAdminSnapshot => {
      const todayRows = agentTodayRes.error ? [] : (agentTodayRes.data ?? []);
      const countedRows = todayRows.filter(
        (r) => String(r.state) !== "skipped",
      );
      const totalSeconds = countedRows.reduce(
        (acc, r) => acc + (r.duration_seconds != null ? Number(r.duration_seconds) : 0),
        0,
      );
      const totalChargedG = countedRows.reduce(
        (acc, r) => acc + (r.charged_g != null ? Number(r.charged_g) : 0),
        0,
      );
      const lastTestRow = agentTestRes.error ? null : agentTestRes.data;
      const lastTestCall: GapiAdminSnapshot["lastTestCall"] = lastTestRow
        ? {
            id: String(lastTestRow.id),
            state: String(lastTestRow.state),
            endReason: lastTestRow.end_reason
              ? String(lastTestRow.end_reason)
              : null,
            errorCode: lastTestRow.error_code
              ? String(lastTestRow.error_code)
              : null,
            durationSeconds:
              lastTestRow.duration_seconds != null
                ? Number(lastTestRow.duration_seconds)
                : null,
            decision: lastTestRow.decision ? String(lastTestRow.decision) : null,
            heardAddress: lastTestRow.heard_address
              ? String(lastTestRow.heard_address)
              : null,
            heardNote: lastTestRow.heard_note
              ? String(lastTestRow.heard_note)
              : null,
            callbackText: lastTestRow.callback_text
              ? String(lastTestRow.callback_text)
              : null,
            createdAt: String(lastTestRow.created_at),
          }
        : null;

      if (!gapiRow) {
        return {
          configured: false,
          status: "not_connected",
          lastError: null,
          lineId: null,
          lineNumber: null,
          availableLines: [],
          agentId: null,
          agentVersion: null,
          currentAgentVersion: AGENT_VERSION,
          promptOutdated: false,
          verifiedAt: null,
          lastTestOkAt: null,
          autoAbandoned: false,
          autoCod: false,
          dailyCallLimit: 30,
          todayStats: { calls: 0, durationMinutes: 0, chargedG: 0 },
          lastTestCall: null,
        };
      }
      const cfg = gapiRow.config;
      const agentVersion =
        typeof cfg.agent_version === "number" ? cfg.agent_version : null;
      const status =
        gapiRow.status === "connected" ||
        gapiRow.status === "error" ||
        gapiRow.status === "disabled"
          ? gapiRow.status
          : "not_connected";
      return {
        configured: true,
        status,
        lastError: gapiRow.lastError,
        lineId:
          typeof cfg.line_id === "string" && cfg.line_id.trim()
            ? cfg.line_id.trim()
            : null,
        lineNumber:
          typeof cfg.line_number === "string" && cfg.line_number.trim()
            ? cfg.line_number.trim()
            : null,
        availableLines: parseAvailableLines(cfg.available_lines),
        agentId:
          typeof cfg.agent_id === "string" && cfg.agent_id.trim()
            ? cfg.agent_id.trim()
            : null,
        agentVersion,
        currentAgentVersion: AGENT_VERSION,
        promptOutdated:
          agentVersion !== null && agentVersion < AGENT_VERSION,
        verifiedAt:
          typeof cfg.verified_at === "string" && cfg.verified_at.trim()
            ? cfg.verified_at.trim()
            : null,
        lastTestOkAt:
          typeof cfg.last_test_ok_at === "string" && cfg.last_test_ok_at.trim()
            ? cfg.last_test_ok_at.trim()
            : null,
        autoAbandoned: cfg.auto_abandoned === true,
        autoCod: cfg.auto_cod === true,
        dailyCallLimit:
          typeof cfg.daily_call_limit === "number" &&
          cfg.daily_call_limit >= 1 &&
          cfg.daily_call_limit <= 200
            ? Math.trunc(cfg.daily_call_limit)
            : 30,
        todayStats: {
          calls: countedRows.length,
          durationMinutes: Math.round((totalSeconds / 60) * 10) / 10,
          chargedG: Math.round(totalChargedG * 100) / 100,
        },
        lastTestCall,
      };
    })(),
    products: (productsRes.data ?? []).map((p) => ({
      id: String(p.id),
      name: String(p.name),
      mxikCode: p.mxik_code ? String(p.mxik_code) : null,
      createdAt: String(p.created_at),
    })),
    funnels: funnelRows.map((f) => {
      const fId = String(f.id);
      return {
        id: fId,
        slug: String(f.slug),
        status: String(f.status) as FunnelStatus,
        productId: f.product_id ? String(f.product_id) : null,
        priceFormatted: formatMoney(
          parseDbTiyin(f.price_tiyin as string | number | null),
        ),
        oldPriceFormatted: f.old_price_tiyin
          ? formatMoney(parseDbTiyin(f.old_price_tiyin as string | number))
          : null,
        deliveryFeeFormatted: formatMoney(
          parseDbTiyin(f.delivery_fee_tiyin as string | number | null),
        ),
        leads7d: leadsByFunnel.get(fId) ?? 0,
        offers: offersByFunnel.get(fId) ?? [],
      };
    }),
    auditLog: (auditRes.data ?? []).map((row) => ({
      id: String(row.id),
      actorEmail: String(row.actor_email),
      action: String(row.action),
      entityType: String(row.entity_type),
      entityId: String(row.entity_id),
      before:
        row.before && typeof row.before === "object"
          ? (row.before as Record<string, unknown>)
          : null,
      after:
        row.after && typeof row.after === "object"
          ? (row.after as Record<string, unknown>)
          : null,
      createdAt: String(row.created_at),
    })),
    members: (membersRes.data ?? []).map((m) => ({
      userId: String(m.user_id),
      email: String(m.email ?? ""),
      mustChangePassword: Boolean(m.must_change_password),
      createdAt: String(m.created_at),
    })),
  };
}

export async function getAdminWorkspaceForNewFunnel(
  sellerSlug: string,
  dbOverride?: SupabaseClient,
): Promise<{
  id: string;
  name: string;
  slug: string;
  atmosConnected: boolean;
} | null> {
  const db = dbOverride ?? adminDb();
  const { data: ws, error: wsErr } = await db
    .from("workspaces")
    .select("id, name, slug")
    .eq("slug", sellerSlug)
    .maybeSingle();
  if (wsErr) throw new Error(wsErr.message);
  if (!ws) return null;

  const wsId = String(ws.id);
  const { data: atmosRow, error: aErr } = await db
    .from("integrations")
    .select("id")
    .eq("workspace_id", wsId)
    .eq("provider", "atmos")
    .eq("status", "connected")
    .maybeSingle();
  if (aErr) throw new Error(aErr.message);

  return {
    id: wsId,
    name: String(ws.name),
    slug: String(ws.slug),
    atmosConnected: Boolean(atmosRow),
  };
}

export interface AdminFunnelEditData {
  id: string;
  workspaceId: string;
  sellerName: string;
  sellerSlug: string;
  slug: string;
  status: FunnelStatus;
  updatedAt: string;
  productId: string | null;
  productName: string;
  mxikCode: string;
  priceSoum: number;
  oldPriceSoum: number | null;
  deliveryFeeSoum: number;
  abandonAfterSec: number;
  atmosConnected: boolean;
  telegramConnected: boolean;
  codEnabled: boolean;
  atmosEnabled: boolean;
  prepayEnabled: boolean;
  prepayAmountSoum: number;
  onlineIncentivePercent: number;
  offers: {
    id: string;
    title: string;
    quantity: number;
    priceSoum: number;
    badge: string;
    isDefault: boolean;
  }[];
  content: FunnelContent;
  countdownEndsAtLocal: string;
  activationReadiness: FunnelActivationReadiness;
}

export async function getAdminFunnelForEdit(
  slug: string,
  dbOverride?: SupabaseClient,
): Promise<AdminFunnelEditData | null> {
  const db = dbOverride ?? adminDb();

  const { data: funnel, error: fErr } = await db
    .from("funnels")
    .select(
      "id, workspace_id, product_id, slug, status, price_tiyin, old_price_tiyin, delivery_fee_tiyin, abandon_after_sec, payment_settings, content, updated_at",
    )
    .eq("slug", slug)
    .maybeSingle();

  if (fErr) throw new Error(fErr.message);
  if (!funnel) return null;

  const funnelId = String(funnel.id);
  const workspaceId = String(funnel.workspace_id);
  const productId = funnel.product_id ? String(funnel.product_id) : null;

  const [wsRes, prodRes, offersRes, atmosRes] = await Promise.all([
    db
      .from("workspaces")
      .select("id, name, slug, telegram_chat_id, meta_pixel_id")
      .eq("id", workspaceId)
      .single(),
    productId
      ? db
          .from("products")
          .select("id, name, mxik_code")
          .eq("id", productId)
          .eq("workspace_id", workspaceId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    db
      .from("funnel_offers")
      .select("id, title, quantity, price_tiyin, badge, is_default, sort")
      .eq("workspace_id", workspaceId)
      .eq("funnel_id", funnelId)
      .order("sort", { ascending: true }),
    db
      .from("integrations")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("provider", "atmos")
      .eq("status", "connected")
      .maybeSingle(),
  ]);

  if (wsRes.error || !wsRes.data) {
    throw new Error(wsRes.error?.message ?? "Workspace topilmadi");
  }
  if (prodRes.error) throw new Error(prodRes.error.message);
  if (offersRes.error) throw new Error(offersRes.error.message);
  if (atmosRes.error) throw new Error(atmosRes.error.message);

  const wsName = String(wsRes.data.name);
  const productName = prodRes.data ? String(prodRes.data.name) : "";
  const mxikCode = prodRes.data?.mxik_code ? String(prodRes.data.mxik_code) : "";

  const priceTiyin = parseDbTiyin(funnel.price_tiyin as string | number);
  const priceSoum = toSoumNumber(priceTiyin);
  const oldPriceSoum = funnel.old_price_tiyin
    ? toSoumNumber(parseDbTiyin(funnel.old_price_tiyin as string | number))
    : null;
  const deliveryFeeSoum = toSoumNumber(
    parseDbTiyin(funnel.delivery_fee_tiyin as string | number),
  );

  const paymentSettings = parsePaymentSettings(funnel.payment_settings);
  const codEnabled = paymentSettings.methods.includes("cod");
  const atmosEnabled = paymentSettings.methods.includes("atmos");
  const prepayEnabled =
    paymentSettings.prepay.enabled && paymentSettings.prepay.value > 0;
  const prepayAmountSoum =
    paymentSettings.prepay.type === "fixed"
      ? toSoumNumber(parseDbTiyin(paymentSettings.prepay.value))
      : Math.round((priceSoum * paymentSettings.prepay.value) / 100);
  const onlineIncentivePercent =
    paymentSettings.online_incentive.type === "percent"
      ? paymentSettings.online_incentive.value
      : 0;

  const rawContentObj =
    funnel.content && typeof funnel.content === "object"
      ? (funnel.content as Record<string, unknown>)
      : {};
  const strictParsedContent = funnelContentSchema.safeParse({
    shopName: wsName,
    ...rawContentObj,
  });
  const content = strictParsedContent.success
    ? strictParsedContent.data
    : parseFunnelContent(rawContentObj, productName || wsName, wsName);

  const offerRows = offersRes.data ?? [];
  const atmosConnected = Boolean(atmosRes.data);
  const telegramConnected = Boolean(wsRes.data.telegram_chat_id);

  const activationReadiness = checkFunnelActivationReadiness({
    content: strictParsedContent.success
      ? strictParsedContent.data
      : { headline: "", images: content.images },
    priceTiyin: priceTiyin.toString(),
    offers: offerRows.map((o) => ({ is_default: Boolean(o.is_default) })),
    paymentSettings,
    atmosConnected,
    telegramConnected,
    pixelConnected: Boolean(wsRes.data.meta_pixel_id),
  });

  return {
    id: funnelId,
    workspaceId,
    sellerName: wsName,
    sellerSlug: String(wsRes.data.slug),
    slug: String(funnel.slug),
    status: String(funnel.status) as FunnelStatus,
    updatedAt: String(funnel.updated_at),
    productId,
    productName,
    mxikCode,
    priceSoum,
    oldPriceSoum,
    deliveryFeeSoum,
    abandonAfterSec: Number(funnel.abandon_after_sec ?? 180),
    atmosConnected,
    telegramConnected,
    codEnabled,
    atmosEnabled,
    prepayEnabled,
    prepayAmountSoum,
    onlineIncentivePercent,
    offers: offerRows.map((o) => ({
      id: String(o.id),
      title: String(o.title),
      quantity: Number(o.quantity),
      priceSoum: toSoumNumber(parseDbTiyin(o.price_tiyin as string | number)),
      badge: o.badge ? String(o.badge) : "",
      isDefault: Boolean(o.is_default),
    })),
    content,
    countdownEndsAtLocal: utcIsoToTashkentLocalInput(content.countdown.endsAt),
    activationReadiness,
  };
}

export interface AdminFunnelPreviewData {
  funnelData: LandingFunnelData;
  status: FunnelStatus;
  sellerSlug: string;
}

export async function getAdminFunnelForPreview(
  slug: string,
  dbOverride?: SupabaseClient,
): Promise<AdminFunnelPreviewData | null> {
  if (!dbOverride && isE2EFixturesEnabled()) {
    const fixture = getE2EFixtureFunnel(slug);
    if (fixture) {
      return {
        funnelData: {
          ...fixture,
          workspace: { ...fixture.workspace, metaPixelId: null },
        },
        status: "draft",
        sellerSlug: fixture.workspace.slug,
      };
    }
  }

  const hasDbEnv =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());

  if (!dbOverride && !hasDbEnv) {
    return null;
  }

  const db = dbOverride ?? adminDb();
  const { data: funnel, error: fErr } = await db
    .from("funnels")
    .select(
      "id, workspace_id, product_id, slug, status, price_tiyin, old_price_tiyin, delivery_fee_tiyin, content",
    )
    .eq("slug", slug)
    .maybeSingle();

  if (fErr) throw new Error(fErr.message);

  if (!funnel) {
    return null;
  }

  const funnelId = String(funnel.id);
  const workspaceId = String(funnel.workspace_id);

  const [wsRes, prodRes, offersRes] = await Promise.all([
    db
      .from("workspaces")
      .select("id, name, slug, default_locale")
      .eq("id", workspaceId)
      .single(),
    funnel.product_id
      ? db
          .from("products")
          .select("id, name, stock_qty")
          .eq("id", String(funnel.product_id))
          .eq("workspace_id", workspaceId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    db
      .from("funnel_offers")
      .select("id, title, quantity, price_tiyin, badge, is_default, sort")
      .eq("workspace_id", workspaceId)
      .eq("funnel_id", funnelId)
      .order("sort", { ascending: true }),
  ]);

  if (wsRes.error || !wsRes.data) {
    throw new Error(wsRes.error?.message ?? "Workspace topilmadi");
  }
  if (prodRes.error) throw new Error(prodRes.error.message);
  if (offersRes.error) throw new Error(offersRes.error.message);

  const wsName = String(wsRes.data.name);
  const productName = prodRes.data ? String(prodRes.data.name) : wsName;
  const content = parseFunnelContent(funnel.content, productName, wsName);

  const offers =
    (offersRes.data ?? []).length > 0
      ? (offersRes.data ?? []).map((o) => ({
          id: String(o.id),
          title: String(o.title),
          quantity: Number(o.quantity),
          priceTiyin: String(o.price_tiyin),
          badge: o.badge ? String(o.badge) : null,
          isDefault: Boolean(o.is_default),
          sort: Number(o.sort ?? 0),
        }))
      : [
          {
            id: "preview-default-offer",
            title: "1 dona",
            quantity: 1,
            priceTiyin: String(funnel.price_tiyin),
            badge: null,
            isDefault: true,
            sort: 0,
          },
        ];

  return {
    funnelData: {
      id: funnelId,
      workspaceId,
      productId: prodRes.data ? String(prodRes.data.id) : funnelId,
      slug: String(funnel.slug),
      locale: wsRes.data.default_locale ? String(wsRes.data.default_locale) : "uz",
      priceTiyin: String(funnel.price_tiyin),
      oldPriceTiyin: funnel.old_price_tiyin ? String(funnel.old_price_tiyin) : null,
      deliveryFeeTiyin: String(funnel.delivery_fee_tiyin ?? "0"),
      workspace: {
        id: workspaceId,
        name: wsName,
        slug: String(wsRes.data.slug),
        // Oldindan ko'rishda Meta Pixel hech qachon yuklanmaydi
        metaPixelId: null,
        metaCurrency: { currency: "UZS" },
      },
      product: {
        id: prodRes.data ? String(prodRes.data.id) : funnelId,
        name: productName,
        stockQty:
          prodRes.data?.stock_qty !== null && prodRes.data?.stock_qty !== undefined
            ? Number(prodRes.data.stock_qty)
            : null,
      },
      content,
      offers,
    },
    status: String(funnel.status) as FunnelStatus,
    sellerSlug: String(wsRes.data.slug),
  };
}
