import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "@/lib/db/admin";
import { getHealthStatus, type HealthPayload } from "@/lib/health";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { display as displayPhone } from "@/lib/phone";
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

/**
 * /admin — har sotuvchi bo'yicha davriy statistika.
 * PostgREST 1000-qator chegarasiga tushmaslik uchun har bir ko'rsatkich alohida
 * select("id", { count: "exact", head: true }) so'rovi bilan olinadi.
 */
export async function getAdminOverview(
  period: AdminPeriod,
  db: SupabaseClient = adminDb(),
  now = new Date(),
): Promise<AdminOverviewData> {
  const fromIso = getTashkentPeriodStartIso(period, now);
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
      customerName: String(row.customer_name),
      customerPhoneDisplay: displayPhone(String(row.customer_phone)),
      location: locParts.length > 0 ? locParts.join(", ") : "—",
      stage: String(row.stage),
      paymentStatus: String(row.payment_status),
      fulfillmentStatus: String(row.fulfillment_status),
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
    customerName: string;
    customerPhoneDisplay: string;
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
  events: Array<{
    id: number;
    type: string;
    fromValue: string | null;
    toValue: string | null;
    actor: string;
    createdAt: string;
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
}

export async function getAdminOrderDetail(
  orderNumber: number,
  db: SupabaseClient = adminDb(),
): Promise<AdminOrderDetailData | null> {
  const { data: orderRow, error: orderErr } = await db
    .from("orders")
    .select(
      "id, number, workspace_id, quantity, subtotal_tiyin, discount_tiyin, delivery_fee_tiyin, total_tiyin, prepay_tiyin, paid_tiyin, cod_tiyin, stage, payment_status, fulfillment_status, payment_method, created_at, customer_name, customer_phone, region, district, utm_source, utm_medium, utm_campaign, utm_content, utm_term, workspaces(name, slug), products(name), funnels(slug), funnel_offers(title)",
    )
    .eq("number", orderNumber)
    .maybeSingle();

  if (orderErr) {
    throw new Error(`Buyurtmani yuklashda xato: ${orderErr.message}`);
  }
  if (!orderRow) return null;

  const orderId = String(orderRow.id);
  const workspaceId = String(orderRow.workspace_id);

  const [eventsRes, paymentsRes, outboxRes, capiRes] = await Promise.all([
    db
      .from("order_events")
      .select("id, type, from_value, to_value, actor, created_at")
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
  ]);

  if (eventsRes.error) throw new Error(eventsRes.error.message);
  if (paymentsRes.error) throw new Error(paymentsRes.error.message);
  if (outboxRes.error) throw new Error(outboxRes.error.message);
  if (capiRes.error) throw new Error(capiRes.error.message);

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
      customerName: String(orderRow.customer_name),
      customerPhoneDisplay: displayPhone(String(orderRow.customer_phone)),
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
    events: (eventsRes.data ?? []).map((ev) => ({
      id: Number(ev.id),
      type: String(ev.type),
      fromValue: ev.from_value ? String(ev.from_value) : null,
      toValue: ev.to_value ? String(ev.to_value) : null,
      actor: String(ev.actor),
      createdAt: String(ev.created_at),
    })),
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
  db: SupabaseClient = adminDb(),
  now = new Date(),
): Promise<AdminSellerItem[]> {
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
}

export async function getAdminHealth(
  db: SupabaseClient = adminDb(),
  now = new Date(),
): Promise<AdminHealthData> {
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
  ]);

  if (outboxRpc.error) throw new Error(outboxRpc.error.message);
  if (deadOutboxRes.error) throw new Error(deadOutboxRes.error.message);
  if (capiFailedRes.error) throw new Error(capiFailedRes.error.message);
  if (webhooksRes.error) throw new Error(webhooksRes.error.message);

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
  };
}
