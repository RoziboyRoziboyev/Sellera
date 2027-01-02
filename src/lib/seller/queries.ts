import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import { parseDbTiyin } from "@/lib/money";
import {
  buildCancelReasonStats,
  getCancelReasonStats,
  type CancelReasonStats,
} from "@/lib/orders/cancel-reason-stats";
import { getSellerPochtaContext } from "@/lib/orders/pochta-actions";
import type { SellerPochtaContext } from "@/lib/integrations/oson-pochta-shipments";
import { isVisibleOrderEvent } from "@/lib/orders/events";
import {
  buildDailyPoints,
  getDailyOrderStats,
  type DailyOrderPoint,
} from "@/lib/orders/daily-stats";
import {
  getCustomerHistorySafe,
  type CustomerOrderHistory,
} from "@/lib/orders/history";
import { ERASED_CUSTOMER_NAME, isErasedPhone } from "@/lib/phone";
import {
  computeOsonPochtaVisibleState,
  type OsonPochtaVisibleState,
} from "@/lib/integrations/oson-pochta-service";
import { loadAgentCallView, type AgentCallView } from "@/lib/agent/call-view";
import type {
  PochtaShipmentState,
  PochtaShipmentSummary,
} from "@/lib/integrations/oson-pochta-shipments";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import {
  FULFILLMENT_STATUSES,
  ORDER_STAGES,
  PAYMENT_STATUSES,
  type AdminPeriod,
  type FulfillmentStatus,
  type OrderStage,
  type PaymentStatus,
} from "@/lib/admin/filters";
import {
  computeConversionPct,
  getTashkentPeriodStartIso,
} from "@/lib/admin/stats";
import { E2E_SELLER_WORKSPACE_ID } from "./auth";

export interface SellerOrderSummary {
  id: string;
  number: number;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  productTitle: string;
  totalTiyin: string;
  stage: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  callbackAt: string | null;
  callbackLate: boolean;
  /** AI agent javobi, faqat hali ko'rib chiqilmagan lidda */
  agentDecision?: string | null;
}

export interface SellerOverviewData {
  period: AdminPeriod;
  visits: number;
  leads: number;
  placed: number;
  paid: number;
  abandoned: number;
  conversionPct: number | null;
  cancelReasons: CancelReasonStats;
  recentOrders: SellerOrderSummary[];
}

/** Kabinetdagi tezkor bo'limlar */
export const SELLER_ORDER_TABS = [
  "new",
  "callback",
  "confirmed",
  "shipped",
  "closed",
] as const;
export type SellerOrderTab = (typeof SELLER_ORDER_TABS)[number];

export interface SellerOrdersFilter {
  tab?: SellerOrderTab;
  overdue?: boolean;
  q?: string;
  stage?: OrderStage;
  paymentStatus?: PaymentStatus;
  fulfillmentStatus?: FulfillmentStatus;
  page: number;
}

export interface SellerOrdersPageData {
  items: SellerOrderSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface SellerOrderDetail {
  id: string;
  number: number;
  createdAt: string;
  updatedAt: string;
  statusVersion: number;
  shippedAt: string | null;
  deliveredAt: string | null;
  returnedAt: string | null;
  cancelReason: string | null;
  customerHistory: CustomerOrderHistory | null;
  stage: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  paymentMethod: string | null;
  customerName: string;
  customerPhone: string;
  region: string | null;
  district: string | null;
  address: string | null;
  comment: string | null;
  operatorNote: string | null;
  callbackAt: string | null;
  adSource: string | null;
  productTitle: string;
  offerTitle: string | null;
  quantity: number;
  subtotalTiyin: string;
  discountTiyin: string;
  deliveryFeeTiyin: string;
  totalTiyin: string;
  prepayTiyin: string;
  paidTiyin: string;
  manualRefundTiyin?: string;
  manualRefundRevision?: number;
  events: {
    id: string;
    type: string;
    fromValue: string | null;
    toValue: string | null;
    createdAt: string;
  }[];
  payments: {
    id: string;
    provider: string;
    kind: string;
    state: string;
    amountTiyin: string;
    createdAt: string;
    paidAt: string | null;
  }[];
  pochtaShipment: PochtaShipmentSummary | null;
  agentCall: AgentCallView | null;
}

export interface SellerFunnelItem {
  id: string;
  slug: string;
  productTitle: string;
  status: string;
  priceTiyin: string;
  visits30d: number;
  orders30d: number;
}

export interface SellerSettingsData {
  workspaceName: string;
  workspaceSlug: string;
  telegramConnected: boolean;
  telegramChatLast4: string | null;
  metaPixelId: string | null;
  metaCapiConnected: boolean;
  metaCurrency: string;
  atmosConnected: boolean;
}

const sellerOrdersFilterSchema = z.object({
  tab: z.enum(SELLER_ORDER_TABS).optional(),
  overdue: z.boolean().optional(),
  q: z.string().trim().max(100).optional(),
  stage: z.enum(ORDER_STAGES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  fulfillmentStatus: z.enum(FULFILLMENT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

/**
 * `or()` filtriga tushadigan matn. Raqam ekrandagi ko'rinishda ("+998 90 123 45 67") yozilsa faqat
 * sonlari qoladi: bazada probelsiz turadi. Apostrof (G'ani, Gʻani, G’ani) `_` bo'ladi, ya'ni istalgan belgi.
 */
export function sanitizeSellerSearchQuery(raw: string): string {
  const text = raw.trim();
  if (/^[#+(]?\d[\d\s()+-]*$/.test(text)) return text.replace(/\D/g, "");
  return text
    .replace(/['\u2018\u2019\u02BB\u02BC`\u00B4]/g, "_")
    .replace(/[^\p{L}\p{N}\s_+-]/gu, "")
    .replace(/^[_\s]+$/, "")
    .trim();
}

export function parseSellerOrdersSearchParams(
  raw: Record<string, string | string[] | undefined>,
): SellerOrdersFilter {
  const first = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  const parsed = sellerOrdersFilterSchema.safeParse({
    tab: first(raw.tab) || undefined,
    overdue: first(raw.tab) === "callback" && first(raw.overdue) === "1" ? true : undefined,
    q: first(raw.q) || undefined,
    stage: first(raw.stage) || undefined,
    paymentStatus: first(raw.payment) || undefined,
    fulfillmentStatus: first(raw.fulfillment) || undefined,
    page: first(raw.page) || 1,
  });
  if (!parsed.success) {
    return { page: 1 };
  }
  return parsed.data;
}

function getE2ESellerFixtureOrders(): SellerOrderDetail[] {
  return [
    {
      id: "00000000-0000-4000-8000-000000000101",
      number: 1001,
      createdAt: "2026-12-13T08:00:00.000Z",
      updatedAt: "2026-12-13T08:00:00.000Z",
      statusVersion: 0,
      shippedAt: null,
      deliveredAt: null,
      returnedAt: null,
      cancelReason: null,
      customerHistory: {
        total: 2,
        delivered: 1,
        returned: 0,
        cancelled: 1,
        open: 0,
      },
      stage: "placed",
      paymentStatus: "unpaid",
      fulfillmentStatus: "new",
      paymentMethod: "cod",
      customerName: "Alisher Valiyev",
      customerPhone: "998901234567",
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      address: null,
      comment: null,
      operatorNote: null,
      callbackAt: null,
      adSource: null,
      productTitle: "Aqlli soat Pro",
      offerTitle: "1 dona",
      quantity: 1,
      subtotalTiyin: "19900000",
      discountTiyin: "0",
      deliveryFeeTiyin: "0",
      totalTiyin: "19900000",
      prepayTiyin: "0",
      paidTiyin: "0",
      events: [
        {
          id: "evt-1",
          type: "lead_captured",
          fromValue: null,
          toValue: "lead_captured",
          createdAt: "2026-12-13T08:00:00.000Z",
        },
        {
          id: "evt-2",
          type: "placed",
          fromValue: "checkout_opened",
          toValue: "placed",
          createdAt: "2026-12-13T08:01:00.000Z",
        },
      ],
      payments: [],
      pochtaShipment: null,
      agentCall: {
        id: "agent-e2e-1",
        kind: "cod",
        attempt: 1,
        state: "ended",
        endReason: "agent_hung_up",
        outcome: "agreed",
        errorCode: null,
        durationSeconds: 48,
        decision: "confirmed",
        heardAddress: "Chilonzor 5-kvartal, 12-uy",
        heardNote: null,
        callbackText: null,
        summary: "🤖 Agent: xaridor rozi",
        transcript: [
          { role: "customer", text: "Alo" },
          { role: "agent", text: "Assalomu alaykum! Aqlli soat Pro bo'yicha qo'ng'iroq qilyapman." },
          { role: "customer", text: "Ha, olaman. Chilonzor 5-kvartal, 12-uy." },
        ],
      },
    },
  ];
}

function toOrderSummary(row: {
  id: string;
  number: number;
  created_at: string;
  total_tiyin: string | number;
  stage: string;
  payment_status: string;
  fulfillment_status: string;
  callback_at?: string | null;
  customers?: { name?: string | null; phone?: string | null } | { name?: string | null; phone?: string | null }[] | null;
  products?: { name?: string | null } | { name?: string | null }[] | null;
}): SellerOrderSummary {
  const customer = Array.isArray(row.customers)
    ? row.customers[0]
    : row.customers;
  const product = Array.isArray(row.products) ? row.products[0] : row.products;
  const rawPhone = customer?.phone ?? "";
  return {
    id: row.id,
    number: row.number,
    createdAt: row.created_at,
    customerName: isErasedPhone(rawPhone)
      ? ERASED_CUSTOMER_NAME
      : (customer?.name ?? "—"),
    customerPhone: rawPhone,
    productTitle: product?.name ?? "—",
    totalTiyin: parseDbTiyin(row.total_tiyin).toString(),
    stage: row.stage,
    paymentStatus: row.payment_status,
    fulfillmentStatus: row.fulfillment_status,
    callbackAt: row.callback_at ?? null,
    callbackLate: Boolean(row.callback_at) && Date.parse(row.callback_at!) < Date.now(),
  };
}

export async function getSellerOverview(
  workspaceId: string,
  period: AdminPeriod,
  dbOverride?: SupabaseClient,
): Promise<SellerOverviewData> {
  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    const orders = getE2ESellerFixtureOrders().map((o) => ({
      id: o.id,
      number: o.number,
      createdAt: o.createdAt,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      productTitle: o.productTitle,
      totalTiyin: o.totalTiyin,
      stage: o.stage,
      paymentStatus: o.paymentStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      callbackAt: o.callbackAt,
      callbackLate: false,
    }));
    return {
      period,
      visits: 12,
      leads: 3,
      placed: 1,
      paid: 0,
      abandoned: 1,
      conversionPct: 33,
      cancelReasons: buildCancelReasonStats({
        no_answer: 1,
        refused: 0,
        expensive: 0,
        duplicate: 0,
        other: 0,
        unspecified: 0,
      }),
      recentOrders: orders,
    };
  }

  const db = dbOverride ?? adminDb();
  const sinceIso = getTashkentPeriodStartIso(period);

  const [
    visitsRes,
    leadsRes,
    placedRes,
    paidRes,
    abandonedRes,
    cancelReasons,
    recentRes,
  ] = await Promise.all([
    db
      .from("visits")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceIso),
    db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceIso),
    db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("stage", "placed")
      .gte("created_at", sinceIso),
    db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .in("payment_status", ["paid", "partially_paid"])
      .gte("created_at", sinceIso),
    db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("stage", "abandoned")
      .gte("created_at", sinceIso),
    getCancelReasonStats(db, { workspaceId, fromIso: sinceIso }),
    db
      .from("orders")
      .select(
        "id, number, created_at, total_tiyin, stage, payment_status, fulfillment_status, callback_at, customers(name, phone), products(name)",
      )
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  if (visitsRes.error) {
    throw new Error(`Seller overview visits xatosi: ${visitsRes.error.message}`);
  }
  if (leadsRes.error) {
    throw new Error(`Seller overview leads xatosi: ${leadsRes.error.message}`);
  }
  if (placedRes.error) {
    throw new Error(`Seller overview placed xatosi: ${placedRes.error.message}`);
  }
  if (paidRes.error) {
    throw new Error(`Seller overview paid xatosi: ${paidRes.error.message}`);
  }
  if (abandonedRes.error) {
    throw new Error(
      `Seller overview abandoned xatosi: ${abandonedRes.error.message}`,
    );
  }
  if (recentRes.error) {
    throw new Error(`Seller overview orders xatosi: ${recentRes.error.message}`);
  }

  const visits = visitsRes.count ?? 0;
  const leads = leadsRes.count ?? 0;
  const placed = placedRes.count ?? 0;
  const paid = paidRes.count ?? 0;
  const abandoned = abandonedRes.count ?? 0;

  return {
    period,
    visits,
    leads,
    placed,
    paid,
    abandoned,
    conversionPct: computeConversionPct(placed, leads),
    cancelReasons,
    recentOrders: (recentRes.data ?? []).map(toOrderSummary),
  };
}

/** Kabinet grafigi. null — qatorlar juda ko'p, chala grafik ko'rsatilmaydi. */
export async function getSellerDailyStats(
  workspaceId: string,
  days: number,
  dbOverride?: SupabaseClient,
): Promise<DailyOrderPoint[] | null> {
  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    const now = Date.now();
    const rows = [5, 3, 3, 1, 1, 1, 0].map((daysAgo, i) => ({
      created_at: new Date(now - daysAgo * 86_400_000).toISOString(),
      stage: i % 2 === 0 ? "placed" : "abandoned",
    }));
    return buildDailyPoints(rows, days, new Date(now));
  }
  return getDailyOrderStats(dbOverride ?? adminDb(), { workspaceId, days });
}

export function getSellerOrderTab(order: {
  fulfillmentStatus: string;
  callbackAt: string | null;
}): SellerOrderTab {
  if (order.fulfillmentStatus === "new") return order.callbackAt ? "callback" : "new";
  if (order.fulfillmentStatus === "confirmed") return "confirmed";
  if (order.fulfillmentStatus === "shipped") return "shipped";
  return "closed";
}

interface TabFilterable {
  eq(column: string, value: string): TabFilterable;
  is(column: string, value: null): TabFilterable;
  not(column: string, operator: string, value: null): TabFilterable;
  in(column: string, values: readonly string[]): TabFilterable;
}

/** Supabase filtrlari o'sha builder'ni qaytaradi; to'liq generic TS2589 beradi. */
function applySellerOrderTab<Q>(builder: Q, tab: SellerOrderTab): Q {
  return tabFilter(builder as unknown as TabFilterable, tab) as unknown as Q;
}

function tabFilter(query: TabFilterable, tab: SellerOrderTab): TabFilterable {
  switch (tab) {
    case "new":
      return query.eq("fulfillment_status", "new").is("callback_at", null);
    case "callback":
      return query.eq("fulfillment_status", "new").not("callback_at", "is", null);
    case "closed":
      return query.in("fulfillment_status", ["delivered", "returned", "cancelled"]);
    default:
      return query.eq("fulfillment_status", tab);
  }
}

export async function getSellerOrderTabCounts(
  workspaceId: string,
  dbOverride?: SupabaseClient,
): Promise<Record<SellerOrderTab, number>> {
  const counts: Record<SellerOrderTab, number> = {
    new: 0,
    callback: 0,
    confirmed: 0,
    shipped: 0,
    closed: 0,
  };
  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    for (const o of getE2ESellerFixtureOrders()) counts[getSellerOrderTab(o)] += 1;
    return counts;
  }
  const db = dbOverride ?? adminDb();
  await Promise.all(
    SELLER_ORDER_TABS.map(async (tab) => {
      const { count, error } = await applySellerOrderTab(
        db
          .from("orders")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId),
        tab,
      );
      if (error) throw new Error(`Seller bo'lim sonlari xatosi: ${error.message}`);
      counts[tab] = count ?? 0;
    }),
  );
  return counts;
}

export async function getSellerOrders(
  workspaceId: string,
  filter: SellerOrdersFilter,
  dbOverride?: SupabaseClient,
): Promise<SellerOrdersPageData> {
  const pageSize = 50;

  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    const all = getE2ESellerFixtureOrders().map((o) => ({
      id: o.id,
      number: o.number,
      createdAt: o.createdAt,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      productTitle: o.productTitle,
      totalTiyin: o.totalTiyin,
      stage: o.stage,
      paymentStatus: o.paymentStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      callbackAt: o.callbackAt,
      callbackLate: false,
    }));
    const filtered = all.filter((item) => {
      if (filter.tab && getSellerOrderTab(item) !== filter.tab) return false;
      if (filter.tab === "callback" && filter.overdue && !(item.callbackAt && Date.parse(item.callbackAt) < Date.now())) return false;
      if (filter.stage && item.stage !== filter.stage) return false;
      if (filter.paymentStatus && item.paymentStatus !== filter.paymentStatus)
        return false;
      if (
        filter.fulfillmentStatus &&
        item.fulfillmentStatus !== filter.fulfillmentStatus
      ) {
        return false;
      }
      if (filter.q) {
        const needle = filter.q.toLowerCase();
        const hay =
          `${item.number} ${item.customerName} ${item.customerPhone}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    return {
      items: filtered,
      total: filtered.length,
      page: 1,
      pageSize,
      totalPages: 1,
    };
  }

  const db = dbOverride ?? adminDb();
  let matchingCustomerIds: string[] | null = null;
  let numericSearch: number | null = null;

  if (filter.q) {
    const trimmed = sanitizeSellerSearchQuery(filter.q);
    if (trimmed.length > 0) {
      if (/^\d{1,9}$/.test(trimmed)) {
        numericSearch = Number(trimmed);
      }
      const { data: custRows, error: custErr } = await db
        .from("customers")
        .select("id")
        .eq("workspace_id", workspaceId)
        .or(`name.ilike.%${trimmed}%,phone.ilike.%${trimmed}%`)
        .limit(100);
      if (custErr) {
        throw new Error(`Seller mijoz qidiruvida xato: ${custErr.message}`);
      }
      matchingCustomerIds = (custRows ?? []).map((c) => c.id);
      if (numericSearch === null && matchingCustomerIds.length === 0) {
        return { items: [], total: 0, page: filter.page, pageSize, totalPages: 1 };
      }
    }
  }

  let query = db
    .from("orders")
    .select(
      "id, number, created_at, total_tiyin, stage, payment_status, fulfillment_status, callback_at, customers(name, phone), products(name)",
      { count: "exact" },
    )
    .eq("workspace_id", workspaceId);

  if (filter.tab) query = applySellerOrderTab(query, filter.tab);
  if (filter.tab === "callback" && filter.overdue) {
    query = query.lt("callback_at", new Date().toISOString());
  }
  if (filter.stage) query = query.eq("stage", filter.stage);
  if (filter.paymentStatus)
    query = query.eq("payment_status", filter.paymentStatus);
  if (filter.fulfillmentStatus)
    query = query.eq("fulfillment_status", filter.fulfillmentStatus);

  if (numericSearch !== null && matchingCustomerIds && matchingCustomerIds.length > 0) {
    query = query.or(
      `number.eq.${numericSearch},customer_id.in.(${matchingCustomerIds.join(",")})`,
    );
  } else if (numericSearch !== null) {
    query = query.eq("number", numericSearch);
  } else if (matchingCustomerIds && matchingCustomerIds.length > 0) {
    query = query.in("customer_id", matchingCustomerIds);
  }

  const from = (filter.page - 1) * pageSize;
  const to = from + pageSize - 1;
  // Qayta aloqada eng yaqin vaqt birinchi turadi
  const { data, count, error } = await (filter.tab === "callback"
    ? query.order("callback_at", { ascending: true })
    : query.order("created_at", { ascending: false })
  ).order("id", { ascending: true }).range(from, to);

  if (error) {
    throw new Error(`Seller buyurtmalar so'rovida xato: ${error.message}`);
  }

  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items: SellerOrderSummary[] = (data ?? []).map(toOrderSummary);
  const decisions = await getAgentDecisions(
    db,
    workspaceId,
    items.filter((o) => o.fulfillmentStatus === "new").map((o) => o.id),
  );

  return {
    items: items.map((o) => ({ ...o, agentDecision: decisions.get(o.id) ?? null })),
    total,
    page: filter.page,
    pageSize,
    totalPages,
  };
}

/** Agent javobi o'qilmasa ro'yxat baribir ochiladi. */
async function getAgentDecisions(
  db: SupabaseClient,
  workspaceId: string,
  orderIds: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (orderIds.length === 0) return map;
  const { data, error } = await db
    .from("agent_calls")
    .select("order_id, decision")
    .eq("workspace_id", workspaceId)
    .in("order_id", orderIds)
    .not("decision", "is", null)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("[kabinet] agent javoblari xatosi:", sanitizeAdminError(error.message));
    return map;
  }
  for (const row of data ?? []) map.set(String(row.order_id), String(row.decision));
  return map;
}

/** Pochta holati o'qilmasa tugma chiqmaydi, buyurtma sahifasi baribir ochiladi. */
export async function getOrderPochtaContext(
  workspaceId: string,
  orderId: string,
): Promise<SellerPochtaContext | null> {
  if (isE2EFixturesEnabled() && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return null;
  try {
    return await getSellerPochtaContext(adminDb(), workspaceId, orderId);
  } catch (err) {
    console.error(
      "[kabinet] pochta holati xatosi:",
      sanitizeAdminError(err instanceof Error ? err.message : String(err)),
    );
    return null;
  }
}

export async function getSellerOrderDetail(
  workspaceId: string,
  orderNumber: number,
  dbOverride?: SupabaseClient,
): Promise<SellerOrderDetail | null> {
  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    const base = getE2ESellerFixtureOrders().find(
      (o) => o.number === orderNumber,
    );
    if (base) return base;
    if (orderNumber === 1002) {
      const sample = getE2ESellerFixtureOrders()[0]!;
      return {
        ...sample,
        id: "00000000-0000-4000-8000-000000000102",
        number: 1002,
        fulfillmentStatus: "shipped",
        shippedAt: "2026-12-14T10:00:00.000Z",
      };
    }
    // Onlayn to'langan buyurtmalar: 1003 tasdiqlangan, 1004 bekor qilingan
    if (orderNumber === 1003 || orderNumber === 1004) {
      const sample = getE2ESellerFixtureOrders()[0]!;
      const cancelled = orderNumber === 1004;
      return {
        ...sample,
        id: `00000000-0000-4000-8000-00000000010${orderNumber - 1000}`,
        number: orderNumber,
        paymentStatus: "paid",
        paymentMethod: "atmos_full",
        payments: [
          {
            id: "pay-e2e-1",
            provider: "atmos",
            kind: "full",
            state: "paid",
            amountTiyin: sample.totalTiyin,
            createdAt: sample.createdAt,
            paidAt: sample.createdAt,
          },
        ],
        paidTiyin: sample.totalTiyin,
        fulfillmentStatus: cancelled ? "cancelled" : "confirmed",
        cancelReason: cancelled ? "refused" : null,
      };
    }
    return null;
  }

  const db = dbOverride ?? adminDb();
  const { data: order, error } = await db
    .from("orders")
    .select(
      "id, number, customer_phone, created_at, updated_at, shipped_at, delivered_at, returned_at, cancel_reason, stage, payment_status, fulfillment_status, status_version, payment_method, quantity, subtotal_tiyin, discount_tiyin, delivery_fee_tiyin, total_tiyin, prepay_tiyin, paid_tiyin, manual_refund_tiyin, manual_refund_revision, region, district, address, customer_comment, operator_note, callback_at, utm_source, utm_campaign, utm_content, customer_id, product_id, offer_id",
    )
    .eq("workspace_id", workspaceId)
    .eq("number", orderNumber)
    .maybeSingle();

  if (error) {
    throw new Error(`Seller buyurtma tafsiloti xatosi: ${error.message}`);
  }
  if (!order) return null;

  const [customerRes, productRes, offerRes, eventsRes, paymentsRes, pochtaShipRes, agentCall] =
    await Promise.all([
      db
        .from("customers")
        .select("name, phone")
        .eq("workspace_id", workspaceId)
        .eq("id", order.customer_id)
        .maybeSingle(),
      db
        .from("products")
        .select("name")
        .eq("workspace_id", workspaceId)
        .eq("id", order.product_id)
        .maybeSingle(),
      order.offer_id
        ? db
            .from("funnel_offers")
            .select("title")
            .eq("workspace_id", workspaceId)
            .eq("id", order.offer_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      db
        .from("order_events")
        .select("id, type, from_value, to_value, created_at, data")
        .eq("workspace_id", workspaceId)
        .eq("order_id", order.id)
        .order("created_at", { ascending: true }),
      db
        .from("payments")
        .select("id, provider, kind, state, amount_tiyin, created_at, paid_at")
        .eq("workspace_id", workspaceId)
        .eq("order_id", order.id)
        .order("created_at", { ascending: true }),
      db
        .from("pochta_shipments")
        .select(
          "id, order_id, seq, attempt_no, external_ref, tracking, tracking_url, state, pochta_status, is_test, error_code, last_synced_at, remote_updated_at, created_at, updated_at",
        )
        .eq("workspace_id", workspaceId)
        .eq("order_id", order.id)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle(),
      loadAgentCallView(db, workspaceId, order.id, {
        erased: isErasedPhone(order.customer_phone),
        withTranscript: true,
      }),
    ]);

  if (customerRes.error) {
    throw new Error(`Seller mijoz ma'lumoti xatosi: ${customerRes.error.message}`);
  }
  if (productRes.error) {
    throw new Error(`Seller mahsulot ma'lumoti xatosi: ${productRes.error.message}`);
  }
  if (offerRes.error) {
    throw new Error(`Seller paket ma'lumoti xatosi: ${offerRes.error.message}`);
  }
  if (eventsRes.error) {
    throw new Error(`Seller hodisalar xatosi: ${eventsRes.error.message}`);
  }
  if (paymentsRes.error) {
    throw new Error(`Seller to'lovlar xatosi: ${paymentsRes.error.message}`);
  }
  if (pochtaShipRes.error) {
    throw new Error(`Seller pochta jo'natma xatosi: ${pochtaShipRes.error.message}`);
  }

  const customerHistory = await getCustomerHistorySafe(db, {
    workspaceId,
    customerId: String(order.customer_id),
    customerPhone: customerRes.data?.phone ?? "",
    before: order.created_at,
    excludeOrderId: order.id,
  });

  return {
    id: order.id,
    number: order.number,
    createdAt: order.created_at,
    updatedAt: String(order.updated_at),
    statusVersion: Number(order.status_version),
    shippedAt: order.shipped_at ?? null,
    deliveredAt: order.delivered_at ?? null,
    returnedAt: order.returned_at ?? null,
    cancelReason: order.cancel_reason ? String(order.cancel_reason) : null,
    customerHistory,
    stage: order.stage,
    paymentStatus: order.payment_status,
    fulfillmentStatus: order.fulfillment_status,
    paymentMethod: order.payment_method,
    customerName: isErasedPhone(customerRes.data?.phone)
      ? ERASED_CUSTOMER_NAME
      : (customerRes.data?.name ?? "—"),
    customerPhone: customerRes.data?.phone ?? "",
    region: order.region,
    district: order.district,
    address: order.address,
    comment: order.customer_comment,
    operatorNote: order.operator_note ?? null,
    callbackAt: order.callback_at ?? null,
    adSource:
      [order.utm_source, order.utm_campaign, order.utm_content]
        .filter((v): v is string => typeof v === "string" && v.trim() !== "")
        .join(" / ") || null,
    productTitle: productRes.data?.name ?? "—",
    offerTitle: offerRes.data?.title ?? null,
    quantity: order.quantity,
    subtotalTiyin: parseDbTiyin(order.subtotal_tiyin).toString(),
    discountTiyin: parseDbTiyin(order.discount_tiyin).toString(),
    deliveryFeeTiyin: parseDbTiyin(order.delivery_fee_tiyin).toString(),
    totalTiyin: parseDbTiyin(order.total_tiyin).toString(),
    prepayTiyin: parseDbTiyin(order.prepay_tiyin).toString(),
    paidTiyin: parseDbTiyin(order.paid_tiyin).toString(),
    manualRefundTiyin: parseDbTiyin(order.manual_refund_tiyin).toString(),
    manualRefundRevision: Number(order.manual_refund_revision ?? 0),
    events: (eventsRes.data ?? [])
      .filter((e) =>
        isVisibleOrderEvent({
          type: String(e.type),
          data: (e as { data?: unknown }).data,
        }),
      )
      .map((e) => ({
        id: e.id,
        type: e.type,
        fromValue: e.from_value,
        toValue: e.to_value,
        createdAt: e.created_at,
      })),
    payments: (paymentsRes.data ?? []).map((p) => ({
      id: p.id,
      provider: p.provider,
      kind: p.kind,
      state: p.state,
      amountTiyin: parseDbTiyin(p.amount_tiyin).toString(),
      createdAt: p.created_at,
      paidAt: p.paid_at,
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
    agentCall,
  };
}

export async function getSellerFunnels(
  workspaceId: string,
  dbOverride?: SupabaseClient,
): Promise<SellerFunnelItem[]> {
  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return [
      {
        id: "funnel-e2e-1",
        slug: "test-mahsulot",
        productTitle: "Aqlli soat Pro",
        status: "active",
        priceTiyin: "19900000",
        visits30d: 12,
        orders30d: 1,
      },
    ];
  }

  const db = dbOverride ?? adminDb();
  const since30d = getTashkentPeriodStartIso("30d");
  const { data: funnels, error: funnelsErr } = await db
    .from("funnels")
    .select("id, slug, status, price_tiyin, products(name)")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });

  if (funnelsErr) {
    throw new Error(`Seller voronkalar so'rovida xato: ${funnelsErr.message}`);
  }
  if (!funnels || funnels.length === 0) return [];

  const results = await Promise.all(
    funnels.map(async (f) => {
      const [visitsRes, ordersRes] = await Promise.all([
        db
          .from("visits")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId)
          .eq("funnel_id", f.id)
          .gte("created_at", since30d),
        db
          .from("orders")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId)
          .eq("funnel_id", f.id)
          .gte("created_at", since30d),
      ]);
      if (visitsRes.error) {
        throw new Error(`Seller voronka visits xatosi: ${visitsRes.error.message}`);
      }
      if (ordersRes.error) {
        throw new Error(`Seller voronka orders xatosi: ${ordersRes.error.message}`);
      }
      const prod = Array.isArray(f.products) ? f.products[0] : f.products;
      return {
        id: f.id,
        slug: f.slug,
        productTitle: prod?.name ?? "—",
        status: f.status,
        priceTiyin: parseDbTiyin(f.price_tiyin ?? 0).toString(),
        visits30d: visitsRes.count ?? 0,
        orders30d: ordersRes.count ?? 0,
      };
    }),
  );

  return results;
}

export async function getSellerSettings(
  workspaceId: string,
  dbOverride?: SupabaseClient,
): Promise<SellerSettingsData | null> {
  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return {
      workspaceName: "E2E Sotuvchi Do'koni",
      workspaceSlug: "e2e-seller",
      telegramConnected: false,
      telegramChatLast4: null,
      metaPixelId: null,
      metaCapiConnected: false,
      metaCurrency: "USD",
      atmosConnected: false,
    };
  }

  const db = dbOverride ?? adminDb();
  const [wsRes, intRes] = await Promise.all([
    db
      .from("workspaces")
      .select("name, slug, telegram_chat_id, meta_pixel_id")
      .eq("id", workspaceId)
      .maybeSingle(),
    db
      .from("integrations")
      .select("provider, status, config")
      .eq("workspace_id", workspaceId),
  ]);

  if (wsRes.error) {
    throw new Error(`Seller sozlamalar workspaces xatosi: ${wsRes.error.message}`);
  }
  if (intRes.error) {
    throw new Error(
      `Seller sozlamalar integrations xatosi: ${intRes.error.message}`,
    );
  }

  const ws = wsRes.data;
  if (!ws) return null;

  const integrations = intRes.data ?? [];
  const metaInt = integrations.find((i) => i.provider === "meta_capi");
  const atmosInt = integrations.find((i) => i.provider === "atmos");

  const rawChat =
    ws.telegram_chat_id !== null && ws.telegram_chat_id !== undefined
      ? String(ws.telegram_chat_id)
      : null;

  const metaConfig =
    metaInt?.config && typeof metaInt.config === "object"
      ? (metaInt.config as Record<string, unknown>)
      : {};

  return {
    workspaceName: ws.name,
    workspaceSlug: ws.slug,
    telegramConnected: Boolean(rawChat),
    telegramChatLast4: rawChat ? rawChat.slice(-4) : null,
    metaPixelId: ws.meta_pixel_id ?? null,
    metaCapiConnected: metaInt?.status === "connected",
    metaCurrency:
      typeof metaConfig.currency === "string" ? metaConfig.currency : "UZS",
    atmosConnected: atmosInt?.status === "connected",
  };
}

export interface SellerCapiEventSummary {
  id: string;
  eventName: string;
  orderNumber: number | null;
  status: string;
  createdAt: string;
  error: string | null;
}

export interface SellerCrmDeliverySummary {
  id: string;
  orderNumber: number | null;
  status: string;
  statusText: string | null;
  createdAt: string;
}

export interface SellerConnectionsData {
  workspaceName: string;
  workspaceSlug: string;
  siteUrl: string;
  telegram: {
    connected: boolean;
    connectCode: string | null;
    botUsername: string | null;
    lastSuccessAt: string | null;
  };
  meta: {
    status: "connected" | "disconnected" | "error";
    pixelId: string | null;
    hasSecret: boolean;
    currency: "UZS" | "USD";
    usdRateUzs: number | null;
    testEventCode: string | null;
    testEventUntil: string | null;
    testEventActive: boolean;
    lastSuccessAt: string | null;
    recentEvents: SellerCapiEventSummary[];
  };
  crm: {
    status: "connected" | "disconnected" | "error";
    url: string | null;
    hasSecret: boolean;
    lastError: string | null;
    lastSuccessAt: string | null;
    recentDeliveries: SellerCrmDeliverySummary[];
  };
  osonPochta: {
    visibleState: OsonPochtaVisibleState;
    webhookUrl: string | null;
    unitWeightG: number | null;
    testMode: boolean;
    hasApiKey: boolean;
    hasWebhookSecret: boolean;
    keyVerifiedAt: string | null;
    lastWebhookAt: string | null;
    lastError: string | null;
    openRealShipmentsCount: number;
  };
  activeFunnels: {
    id: string;
    slug: string;
    productTitle: string;
  }[];
}

export async function getSellerConnections(
  workspaceId: string,
  dbOverride?: SupabaseClient,
): Promise<SellerConnectionsData | null> {
  const siteUrl = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://sellera.uz"
  ).replace(/\/+$/, "");

  const botUsername = process.env.TELEGRAM_BOT_USERNAME?.trim() || null;

  if (
    !dbOverride &&
    isE2EFixturesEnabled() &&
    workspaceId === E2E_SELLER_WORKSPACE_ID &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  ) {
    return {
      workspaceName: "E2E Sotuvchi Do'koni",
      workspaceSlug: "e2e-seller",
      siteUrl,
      telegram: {
        connected: false,
        connectCode: "E2E-1234",
        botUsername,
        lastSuccessAt: null,
      },
      meta: {
        status: "disconnected",
        pixelId: null,
        hasSecret: false,
        currency: "USD",
        usdRateUzs: null,
        testEventCode: null,
        testEventUntil: null,
        testEventActive: false,
        lastSuccessAt: null,
        recentEvents: [],
      },
      crm: {
        status: "disconnected",
        url: null,
        hasSecret: false,
        lastError: null,
        lastSuccessAt: null,
        recentDeliveries: [],
      },
      osonPochta: {
        visibleState: "disconnected",
        webhookUrl: null,
        unitWeightG: null,
        testMode: true,
        hasApiKey: false,
        hasWebhookSecret: false,
        keyVerifiedAt: null,
        lastWebhookAt: null,
        lastError: null,
        openRealShipmentsCount: 0,
      },
      activeFunnels: [
        {
          id: "funnel-e2e-1",
          slug: "test-mahsulot",
          productTitle: "Aqlli soat Pro",
        },
      ],
    };
  }

  const db = dbOverride ?? adminDb();
  const [
    wsRes,
    intRes,
    funnelsRes,
    tgLastRes,
    capiEventsRes,
    capiOutboxRes,
    crmRecentRes,
    crmLastRes,
  ] = await Promise.all([
    db
      .from("workspaces")
      .select("name, slug, telegram_chat_id, telegram_connect_code, meta_pixel_id")
      .eq("id", workspaceId)
      .maybeSingle(),
    db
      .from("integrations")
      .select("id, provider, status, config, secret_id, last_error")
      .eq("workspace_id", workspaceId)
      .in("provider", ["meta_capi", "crm_webhook", "oson_pochta"]),
    db
      .from("funnels")
      .select("id, slug, products(name)")
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .order("created_at", { ascending: false }),
    db
      .from("outbox")
      .select("done_at, created_at")
      .eq("workspace_id", workspaceId)
      .in("topic", ["telegram.send", "telegram.edit", "telegram.reply"])
      .eq("status", "done")
      // "no_chat" va "skipped" ham done, lekin yuborilmagan: haqiqiysida last_error bo'sh
      .is("last_error", null)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from("capi_events")
      .select("id, order_id, event_name, status, sent_at, event_time, orders(number)")
      .eq("workspace_id", workspaceId)
      .order("event_time", { ascending: false })
      .limit(5),
    db
      .from("outbox")
      .select("order_id, payload, last_error")
      .eq("workspace_id", workspaceId)
      .eq("topic", "capi.send")
      .not("last_error", "is", null)
      .order("id", { ascending: false })
      .limit(20),
    db
      .from("outbox")
      .select("id, order_id, status, last_error, done_at, created_at")
      .eq("workspace_id", workspaceId)
      .in("topic", ["crm.upsert", "crm.update"])
      .order("id", { ascending: false })
      .limit(5),
    db
      .from("outbox")
      .select("done_at, created_at")
      .eq("workspace_id", workspaceId)
      .in("topic", ["crm.upsert", "crm.update"])
      .eq("status", "done")
      .like("last_error", "HTTP 2%") // outbox_complete muvaffaqiyat izohi: "HTTP 200"
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (wsRes.error) {
    throw new Error(`Seller ulanishlar workspaces xatosi: ${wsRes.error.message}`);
  }
  if (intRes.error) {
    throw new Error(`Seller ulanishlar integrations xatosi: ${intRes.error.message}`);
  }
  if (funnelsRes.error) {
    throw new Error(`Seller ulanishlar funnels xatosi: ${funnelsRes.error.message}`);
  }
  if (tgLastRes.error) {
    throw new Error(`Seller ulanishlar telegram outbox xatosi: ${tgLastRes.error.message}`);
  }
  if (capiEventsRes.error) {
    throw new Error(`Seller ulanishlar capi_events xatosi: ${capiEventsRes.error.message}`);
  }
  if (capiOutboxRes.error) {
    throw new Error(`Seller ulanishlar capi outbox xatosi: ${capiOutboxRes.error.message}`);
  }
  if (crmRecentRes.error) {
    throw new Error(`Seller ulanishlar crm outbox xatosi: ${crmRecentRes.error.message}`);
  }
  if (crmLastRes.error) {
    throw new Error(`Seller ulanishlar crm last xatosi: ${crmLastRes.error.message}`);
  }

  const ws = wsRes.data;
  if (!ws) return null;

  // outbox.order_id da tashqi kalit yo'q: `orders(number)` join qilinmaydi (PGRST200)
  const crmOrderIds = [
    ...new Set(
      (crmRecentRes.data ?? []).flatMap((row) =>
        row.order_id ? [String(row.order_id)] : [],
      ),
    ),
  ];
  const crmOrderNumbers = new Map<string, number>();
  if (crmOrderIds.length > 0) {
    const { data: orderRows, error: ordersError } = await db
      .from("orders")
      .select("id, number")
      .eq("workspace_id", workspaceId)
      .in("id", crmOrderIds);
    if (ordersError) {
      throw new Error(`Seller ulanishlar crm orders xatosi: ${ordersError.message}`);
    }
    for (const row of orderRows ?? []) {
      crmOrderNumbers.set(String(row.id), Number(row.number));
    }
  }

  const allInts = intRes.data ?? [];
  const metaInt = allInts.find((i) => i.provider === "meta_capi") ?? null;
  const crmInt = allInts.find((i) => i.provider === "crm_webhook") ?? null;
  const osonInt = allInts.find((i) => i.provider === "oson_pochta") ?? null;

  let openRealShipmentsCount = 0;
  if (osonInt && osonInt.status !== "disabled") {
    const openShipmentsRes = await db
      .from("pochta_shipments")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("is_test", false)
      .in("state", ["creating", "active"]);
    if (openShipmentsRes.error) {
      throw new Error(
        `Seller ulanishlar ochiq jo'natmalar xatosi: ${openShipmentsRes.error.message}`,
      );
    }
    openRealShipmentsCount = openShipmentsRes.count ?? 0;
  }
  const metaConfig =
    metaInt?.config && typeof metaInt.config === "object"
      ? (metaInt.config as Record<string, unknown>)
      : {};
  const hasSecret = Boolean(metaInt?.secret_id);
  const pixelId = ws.meta_pixel_id ? String(ws.meta_pixel_id) : null;

  const outboxErrorMap = new Map<string, string>();
  for (const row of capiOutboxRes.data ?? []) {
    const orderId = row.order_id ? String(row.order_id) : null;
    const payload =
      row.payload && typeof row.payload === "object"
        ? (row.payload as Record<string, unknown>)
        : null;
    const eventName =
      payload && typeof payload.event_name === "string"
        ? payload.event_name
        : null;
    if (!orderId || !eventName || !row.last_error) continue;
    const key = `${orderId}:${eventName}`;
    if (!outboxErrorMap.has(key)) {
      const clean = sanitizeAdminError(String(row.last_error));
      if (clean) outboxErrorMap.set(key, clean);
    }
  }

  const recentEvents: SellerCapiEventSummary[] = (capiEventsRes.data ?? []).map(
    (ev) => {
      const ordRel = Array.isArray(ev.orders) ? ev.orders[0] : ev.orders;
      const errKey = `${String(ev.order_id)}:${String(ev.event_name)}`;
      return {
        id: String(ev.id),
        eventName: String(ev.event_name),
        orderNumber:
          ordRel && typeof ordRel.number === "number" ? ordRel.number : null,
        status: String(ev.status),
        createdAt: String(ev.sent_at ?? ev.event_time),
        error: ev.status === "failed" ? (outboxErrorMap.get(errKey) ?? null) : null,
      };
    },
  );

  const lastSent = recentEvents.find((e) => e.status === "sent");
  const hasFailedRecent = recentEvents[0]?.status === "failed";
  const metaStatus: "connected" | "disconnected" | "error" =
    metaInt?.status === "error" || (pixelId && hasSecret && hasFailedRecent)
      ? "error"
      : metaInt?.status === "connected" && pixelId && hasSecret
        ? "connected"
        : "disconnected";

  const rawUsdRate = metaConfig.usd_rate_uzs;
  const usdRateUzs =
    typeof rawUsdRate === "number" && Number.isFinite(rawUsdRate)
      ? rawUsdRate
      : null;

  return {
    workspaceName: String(ws.name),
    workspaceSlug: String(ws.slug),
    siteUrl,
    telegram: {
      connected:
        ws.telegram_chat_id !== null && ws.telegram_chat_id !== undefined,
      connectCode: ws.telegram_connect_code
        ? String(ws.telegram_connect_code)
        : null,
      botUsername,
      lastSuccessAt: tgLastRes.data
        ? String(tgLastRes.data.done_at ?? tgLastRes.data.created_at)
        : null,
    },
    meta: {
      status: metaStatus,
      pixelId,
      hasSecret,
      currency: metaConfig.currency === "UZS" ? "UZS" : "USD",
      usdRateUzs,
      testEventCode:
        typeof metaConfig.test_event_code === "string"
          ? metaConfig.test_event_code
          : null,
      testEventUntil:
        typeof metaConfig.test_event_until === "string"
          ? metaConfig.test_event_until
          : null,
      testEventActive: Boolean(
        typeof metaConfig.test_event_code === "string" &&
          metaConfig.test_event_code.trim() &&
          typeof metaConfig.test_event_until === "string" &&
          Date.parse(metaConfig.test_event_until) > Date.now(),
      ),
      lastSuccessAt: lastSent?.createdAt ?? null,
      recentEvents,
    },
    crm: (() => {
      const crmCfg =
        crmInt?.config && typeof crmInt.config === "object"
          ? (crmInt.config as Record<string, unknown>)
          : {};
      const crmUrl = typeof crmCfg.url === "string" && crmCfg.url ? crmCfg.url : null;
      const crmHasSecret = Boolean(crmInt?.secret_id);
      const crmStatus: "connected" | "disconnected" | "error" =
        !crmInt || crmInt.status === "disabled" || !crmUrl || !crmHasSecret
          ? "disconnected"
          : crmInt.status === "error"
            ? "error"
            : "connected";

      function formatCrmErr(raw: unknown): string | null {
        if (typeof raw !== "string" || !raw.trim()) return null;
        if (raw.includes("message_id kutish muddati tugadi")) {
          return "CRM 24 soat javob bermadi";
        }
        return sanitizeAdminError(raw) ?? null;
      }

      return {
        status: crmStatus,
        url: crmUrl,
        hasSecret: crmHasSecret,
        lastError: formatCrmErr(crmInt?.last_error),
        lastSuccessAt: crmLastRes.data
          ? String(crmLastRes.data.done_at ?? crmLastRes.data.created_at)
          : null,
        recentDeliveries: (crmRecentRes.data ?? []).map((row) => {
          return {
            id: String(row.id),
            orderNumber: crmOrderNumbers.get(String(row.order_id)) ?? null,
            status: String(row.status),
            statusText: formatCrmErr(row.last_error),
            createdAt: String(row.done_at ?? row.created_at),
          };
        }),
      };
    })(),
    osonPochta: (() => {
      const cfg =
        osonInt?.config && typeof osonInt.config === "object"
          ? (osonInt.config as Record<string, unknown>)
          : {};
      const hasSecretId = Boolean(osonInt?.secret_id);
      const hasApiKey = hasSecretId && cfg.has_api_key === true;
      const hasWebhookSecret = hasSecretId && cfg.has_webhook_secret === true;
      const keyVerifiedAt =
        typeof cfg.key_verified_at === "string" && cfg.key_verified_at.trim()
          ? cfg.key_verified_at.trim()
          : null;
      const lastWebhookAt =
        typeof cfg.last_webhook_at === "string" && cfg.last_webhook_at.trim()
          ? cfg.last_webhook_at.trim()
          : null;
      const rawWeight = cfg.unit_weight_g;
      const unitWeightG =
        typeof rawWeight === "number" && Number.isInteger(rawWeight) && rawWeight > 0
          ? rawWeight
          : null;
      const visibleState = computeOsonPochtaVisibleState({
        status: osonInt?.status ? String(osonInt.status) : null,
        hasSecretId,
        hasApiKey,
        keyVerifiedAt,
        hasWebhookSecret,
      });

      return {
        visibleState,
        webhookUrl:
          osonInt && osonInt.status !== "disabled" && osonInt.id
            ? `${siteUrl}/api/webhooks/osonpochta/${String(osonInt.id)}`
            : null,
        unitWeightG,
        testMode: cfg.test_mode !== false,
        hasApiKey,
        hasWebhookSecret,
        keyVerifiedAt,
        lastWebhookAt,
        lastError: sanitizeAdminError(
          typeof osonInt?.last_error === "string" ? osonInt.last_error : null,
        ),
        openRealShipmentsCount,
      };
    })(),
    activeFunnels: (funnelsRes.data ?? []).map((f) => {
      const prod = Array.isArray(f.products) ? f.products[0] : f.products;
      return {
        id: String(f.id),
        slug: String(f.slug),
        productTitle: prod?.name ? String(prod.name) : "—",
      };
    }),
  };
}
