import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import type { OsonPochtaVaultSecret } from "@/lib/integrations/oson-pochta-service";
import {
  formatReceiverPhoneForPochta,
  KNOWN_POCHTA_4XX_CODES,
  normalizeAddressForCompare,
  normalizePhoneDigitsForCompare,
  sanitizeTrackingUrl,
} from "@/lib/integrations/oson-pochta-shipments";
import type {
  OutboxHandlerResult,
  OutboxRow,
} from "@/lib/outbox/handlers/telegram";
import { isErasedPhone } from "@/lib/phone";
import { readJsonSecret } from "@/lib/secrets/vault";

export const POCHTA_BASE_URL = "https://osonpochta.uz/api/v1";
export const SUPPORTED_POCHTA_OUTBOX_TOPICS = [
  "pochta.geo",
  "pochta.create",
  "pochta.cancel",
  "pochta.sync",
] as const;
export const POCHTA_GEO_TIMEOUT_MS = 6_000;
export const POCHTA_ROW_BUDGET_MS = 6_000;
export const POCHTA_MIN_POST_BUDGET_MS = 3_000;
export const POCHTA_CREATE_CANCEL_MAX_ATTEMPTS = 5;
export const POCHTA_GEO_MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MB
export const POCHTA_CANCEL_REASON = "Sotuvchi bekor qildi";
export const POCHTA_UNAVAILABLE_MSG = "Oson Pochta javob bermayapti";
export const POCHTA_INVALID_KEY_MSG = "Kalit noto'g'ri yoki bekor qilingan";

const pochtaRegionsResponseSchema = z
  .object({
    regions: z.array(
      z
        .object({
          id: z.number().int(),
          name_uz: z.string().min(1),
          active: z.boolean(),
          soato: z.string().nullable().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

const pochtaDistrictsResponseSchema = z
  .object({
    districts: z.array(
      z
        .object({
          id: z.number().int(),
          region_id: z.number().int(),
          name_uz: z.string().min(1),
          active: z.boolean(),
          soato: z.string().nullable().optional(),
          kind: z.string().nullable().optional(),
          branch_id: z.number().int().nullable().optional(),
          lat: z.number().nullable().optional(),
          lon: z.number().nullable().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

const pochtaShipmentObjectSchema = z
  .object({
    tracking: z.string().min(1),
    external_ref: z.string().nullable().optional(),
    status: z.string().min(1),
    is_test: z.boolean(),
    attempt_count: z.number().int().nullable().optional(),
    cancellable: z.boolean().nullable().optional(),
    updated_at: z.string().nullable().optional(),
    tracking_url: z.string().nullable().optional(),
    receiver_phone: z.string().nullable().optional(),
    receiver_address: z.string().nullable().optional(),
    cod_amount: z.number(),
  })
  .passthrough();

const pochtaSingleEnvelopeSchema = z
  .object({
    shipment: pochtaShipmentObjectSchema,
    partial_at: z.string().nullable().optional(),
  })
  .passthrough();

const pochtaSearchEnvelopeSchema = z
  .object({
    shipments: z.array(pochtaShipmentObjectSchema),
  })
  .passthrough();

const pochtaErrorSchema = z
  .object({
    code: z.string().optional(),
    fields: z
      .array(
        z
          .object({
            field: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

export interface PochtaDistrictSyncRow {
  id: number;
  region_id: number;
  region_name: string | null;
  name_uz: string;
  kind: string | null;
  soato: string | null;
  active: boolean;
}

export interface PochtaIntegrationRecord {
  status: "connected" | "error" | "disabled";
  keyVersion: string | null;
  apiKey: string | null;
}

export interface PochtaShipmentForHandler {
  id: string;
  workspaceId: string;
  orderId: string;
  seq: number;
  attemptNo: number;
  externalRef: string;
  tracking: string | null;
  state: string;
  pochtaStatus: string | null;
  districtId: number;
  weightG: number;
  codTiyin: string;
  isTest: boolean;
  orderStage: string;
  orderFulfillmentStatus: string;
  orderCustomerName: string;
  orderCustomerPhone: string;
  orderAddress: string | null;
  orderComment: string | null;
  productName: string;
  offerTitle: string | null;
}

export interface PochtaHandlerStore {
  getPochtaIntegration(
    workspaceId: string,
  ): Promise<PochtaIntegrationRecord | null>;
  syncDistricts(
    rows: PochtaDistrictSyncRow[],
    syncedAtIso: string,
  ): Promise<void>;
  applyKeyVerificationResult(
    workspaceId: string,
    keyVersion: string,
    result: {
      status: "connected" | "error";
      lastError: string | null;
      verifiedAt: string | null;
    },
  ): Promise<boolean>;
  getShipmentForHandler?(
    workspaceId: string,
    shipmentId: string,
  ): Promise<PochtaShipmentForHandler | null>;
  completeCreate?(params: {
    workspaceId: string;
    shipmentId: string;
    tracking: string;
    trackingUrl: string | null;
    pochtaStatus: string;
    remoteUpdatedAt: string | null;
  }): Promise<boolean>;
  failShipment?(
    workspaceId: string,
    shipmentId: string,
    errorCode: string,
  ): Promise<boolean>;
  completeCancel?(
    workspaceId: string,
    shipmentId: string,
    outcome: "cancelled" | "not_cancellable" | "dead",
  ): Promise<boolean>;
  applyStatus?(params: {
    workspaceId: string;
    shipmentId: string;
    pochtaStatus: string;
    remoteIsTest: boolean;
    remoteUpdatedAt: string | null;
    codAmountUzs: number;
    partialAt: string | null;
    attemptCount: number | null;
    trackingUrl: string | null;
  }): Promise<unknown>;
  markRemoteNotFound?(
    workspaceId: string,
    orderId: string,
    shipmentId: string,
    nowIso: string,
  ): Promise<void>;
  enqueueOpsAlert?(
    workspaceId: string,
    orderId: string,
    alert:
      | "pochta_price_mismatch"
      | "pochta_ref_mismatch"
      | "pochta_outcome_conflict"
      | "pochta_remote_not_found"
      | "pochta_test_mismatch",
    detail?: string | null,
  ): Promise<void>;
}

export interface PochtaHandlerDeps {
  store?: PochtaHandlerStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

export function createSupabasePochtaStore(): PochtaHandlerStore {
  const db = adminDb();

  return {
    async getPochtaIntegration(workspaceId) {
      const { data, error } = await db
        .from("integrations")
        .select("status, config, secret_id")
        .eq("workspace_id", workspaceId)
        .eq("provider", "oson_pochta")
        .maybeSingle();

      if (error) {
        throw new Error(
          `Oson Pochta integratsiyasini o'qishda xato: ${error.message}`,
        );
      }
      if (!data) return null;

      const cfg =
        data.config &&
        typeof data.config === "object" &&
        !Array.isArray(data.config)
          ? (data.config as Record<string, unknown>)
          : {};
      const keyVersion =
        typeof cfg.key_version === "string" && cfg.key_version.trim()
          ? cfg.key_version.trim()
          : null;

      let apiKey: string | null = null;
      if (data.status !== "disabled" && data.secret_id) {
        const parsed = await readJsonSecret<OsonPochtaVaultSecret>(
          String(data.secret_id),
        );
        apiKey = parsed?.api_key?.trim() || null;
      }

      return {
        status: data.status as "connected" | "error" | "disabled",
        keyVersion,
        apiKey,
      };
    },

    async syncDistricts(rows, syncedAtIso) {
      const { error } = await db.rpc("sync_pochta_districts", {
        p_rows: rows,
        p_synced_at: syncedAtIso,
      });
      if (error) {
        throw new Error(`pochta_districts sinxronlashda xato: ${error.message}`);
      }
    },

    async applyKeyVerificationResult(workspaceId, keyVersion, result) {
      const { data, error } = await db.rpc("apply_pochta_geo_result", {
        p_workspace_id: workspaceId,
        p_key_version: keyVersion,
        p_status: result.status,
        p_last_error: result.lastError,
        p_verified_at: result.verifiedAt,
      });
      if (error) {
        throw new Error(`apply_pochta_geo_result xatosi: ${error.message}`);
      }
      return Boolean(data);
    },

    async getShipmentForHandler(workspaceId, shipmentId) {
      const { data: ship, error: shipErr } = await db
        .from("pochta_shipments")
        .select(
          "id, workspace_id, order_id, seq, attempt_no, external_ref, tracking, state, pochta_status, district_id, weight_g, cod_tiyin, is_test",
        )
        .eq("id", shipmentId)
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      if (shipErr) {
        throw new Error(`pochta_shipments o'qishda xato: ${shipErr.message}`);
      }
      if (!ship) return null;

      const { data: order, error: orderErr } = await db
        .from("orders")
        .select(
          "id, product_id, offer_id, stage, fulfillment_status, customer_name, customer_phone, address, customer_comment",
        )
        .eq("id", String(ship.order_id))
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      if (orderErr) {
        throw new Error(`orders o'qishda xato: ${orderErr.message}`);
      }
      if (!order) return null;

      const { data: product } = await db
        .from("products")
        .select("name")
        .eq("id", String(order.product_id))
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      let offerTitle: string | null = null;
      if (order.offer_id) {
        const { data: offer } = await db
          .from("funnel_offers")
          .select("title")
          .eq("id", String(order.offer_id))
          .eq("workspace_id", workspaceId)
          .maybeSingle();
        offerTitle = offer?.title ? String(offer.title) : null;
      }

      return {
        id: String(ship.id),
        workspaceId: String(ship.workspace_id),
        orderId: String(ship.order_id),
        seq: Number(ship.seq),
        attemptNo: Number(ship.attempt_no),
        externalRef: String(ship.external_ref),
        tracking: ship.tracking ? String(ship.tracking) : null,
        state: String(ship.state),
        pochtaStatus: ship.pochta_status ? String(ship.pochta_status) : null,
        districtId: Number(ship.district_id),
        weightG: Number(ship.weight_g),
        codTiyin: String(ship.cod_tiyin),
        isTest: Boolean(ship.is_test),
        orderStage: String(order.stage),
        orderFulfillmentStatus: String(order.fulfillment_status),
        orderCustomerName: String(order.customer_name),
        orderCustomerPhone: String(order.customer_phone),
        orderAddress: order.address ? String(order.address) : null,
        orderComment: order.customer_comment ? String(order.customer_comment) : null,
        productName: product?.name ? String(product.name) : "Mahsulot",
        offerTitle,
      };
    },

    async completeCreate(params) {
      const { data, error } = await db.rpc("complete_pochta_create", {
        p_workspace_id: params.workspaceId,
        p_shipment_id: params.shipmentId,
        p_tracking: params.tracking,
        p_tracking_url: sanitizeTrackingUrl(params.trackingUrl),
        p_pochta_status: params.pochtaStatus,
        p_remote_updated_at: params.remoteUpdatedAt,
      });
      if (error) {
        throw new Error(`complete_pochta_create xatosi: ${error.message}`);
      }
      return Boolean(data);
    },

    async failShipment(workspaceId, shipmentId, errorCode) {
      const { data, error } = await db.rpc("fail_pochta_shipment", {
        p_workspace_id: workspaceId,
        p_shipment_id: shipmentId,
        p_error_code: errorCode,
      });
      if (error) {
        throw new Error(`fail_pochta_shipment xatosi: ${error.message}`);
      }
      return Boolean(data);
    },

    async completeCancel(workspaceId, shipmentId, outcome) {
      const { data, error } = await db.rpc("complete_pochta_cancel", {
        p_workspace_id: workspaceId,
        p_shipment_id: shipmentId,
        p_outcome: outcome,
      });
      if (error) {
        throw new Error(`complete_pochta_cancel xatosi: ${error.message}`);
      }
      return Boolean(data);
    },

    async applyStatus(params) {
      const { data, error } = await db.rpc("apply_pochta_status", {
        p_workspace_id: params.workspaceId,
        p_shipment_id: params.shipmentId,
        p_pochta_status: params.pochtaStatus,
        p_remote_is_test: params.remoteIsTest,
        p_remote_updated_at: params.remoteUpdatedAt,
        p_cod_amount_uzs: params.codAmountUzs,
        p_partial_at: params.partialAt,
        p_attempt_count: params.attemptCount,
        p_tracking_url: sanitizeTrackingUrl(params.trackingUrl),
      });
      if (error) {
        throw new Error(error.message);
      }
      return data;
    },

    async markRemoteNotFound(workspaceId, orderId, shipmentId, nowIso) {
      const { error: updErr } = await db
        .from("pochta_shipments")
        .update({
          error_code: "remote_not_found",
          last_synced_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", shipmentId)
        .eq("workspace_id", workspaceId);
      if (updErr) {
        throw new Error(`remote_not_found saqlashda xato: ${updErr.message}`);
      }
      const { error: alertErr } = await db.rpc("enqueue_pochta_ops_alert", {
        p_workspace_id: workspaceId,
        p_order_id: orderId,
        p_alert: "pochta_remote_not_found",
        p_detail: shipmentId,
      });
      if (alertErr) {
        throw new Error(`enqueue_pochta_ops_alert xatosi: ${alertErr.message}`);
      }
    },

    async enqueueOpsAlert(workspaceId, orderId, alert, detail = null) {
      const { error } = await db.rpc("enqueue_pochta_ops_alert", {
        p_workspace_id: workspaceId,
        p_order_id: orderId,
        p_alert: alert,
        p_detail: detail,
      });
      if (error) {
        throw new Error(`enqueue_pochta_ops_alert xatosi: ${error.message}`);
      }
    },
  };
}

function parseRetryAfterSec(headerValue: string | null): number {
  if (!headerValue) return 60;
  const trimmed = headerValue.trim();
  const num = Number(trimmed);
  if (Number.isFinite(num) && num > 0) {
    return Math.min(3600, Math.max(5, Math.ceil(num)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diffSec = Math.ceil((dateMs - Date.now()) / 1000);
    return Math.min(3600, Math.max(5, diffSec));
  }
  return 60;
}

async function readBoundedText(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;

  if (response.body) {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > POCHTA_GEO_MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("response_too_large");
      }
      chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  }

  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > POCHTA_GEO_MAX_RESPONSE_BYTES) {
    throw new Error("response_too_large");
  }
  return text;
}

function parsePochtaErrorResponse(text: string): {
  code: string | null;
  fieldNames: string[];
} {
  try {
    const parsed = pochtaErrorSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      return { code: null, fieldNames: [] };
    }
    const rawCode = parsed.data.code?.trim().toLowerCase() ?? "";
    const code = /^[a-z0-9_]{1,64}$/.test(rawCode) ? rawCode : null;
    // fields[] dan faqat field nomi log'ga, text HECH QACHON olinmaydi
    const fieldNames = (parsed.data.fields ?? [])
      .map((f) => (typeof f.field === "string" ? f.field.trim() : ""))
      .filter((n) => /^[a-z0-9_.-]{1,64}$/i.test(n));
    return { code, fieldNames };
  } catch {
    return { code: null, fieldNames: [] };
  }
}

// Item 6: taymer sarlavha + tana o'qishining HAMMASINI qamrab oladi
async function fetchAndReadPochta(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ status: number; headers: Headers; bodyText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const res = await fetchImpl(url, {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
    const bodyText = await readBoundedText(res);
    return { status: res.status, headers: res.headers, bodyText };
  } finally {
    clearTimeout(timer);
  }
}

async function markAuthFailedIfCurrent(
  store: PochtaHandlerStore,
  workspaceId: string,
  keyVersion: string | null,
): Promise<void> {
  if (!keyVersion) return;
  await store.applyKeyVerificationResult(workspaceId, keyVersion, {
    status: "error",
    lastError: POCHTA_INVALID_KEY_MSG,
    verifiedAt: null,
  });
}

async function fetchGeoJson(
  fetchImpl: typeof fetch,
  path: "/geo/regions" | "/geo/districts",
  apiKey: string,
  signal: AbortSignal,
): Promise<
  | { kind: "ok"; data: unknown }
  | { kind: "auth_error"; status: number }
  | { kind: "rate_limited"; retryAfterSec: number }
  | { kind: "unavailable" }
> {
  const res = await fetchImpl(`${POCHTA_BASE_URL}${path}`, {
    method: "GET",
    redirect: "manual",
    signal,
    headers: {
      "X-Api-Key": apiKey,
      "X-Lang": "uz",
      Accept: "application/json",
    },
  });

  if (res.status === 401 || res.status === 403) {
    return { kind: "auth_error", status: res.status };
  }
  if (res.status === 429) {
    return {
      kind: "rate_limited",
      retryAfterSec: parseRetryAfterSec(res.headers.get("retry-after")),
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return { kind: "unavailable" };
  }

  const data = JSON.parse(await readBoundedText(res)) as unknown;
  return { kind: "ok", data };
}

export async function markPochtaGeoDeadIfCurrent(
  row: OutboxRow,
  store: PochtaHandlerStore,
): Promise<void> {
  if (row.topic !== "pochta.geo") return;
  const keyVersion =
    typeof row.payload?.key_version === "string"
      ? row.payload.key_version.trim()
      : "";
  if (!keyVersion) return;

  await store.applyKeyVerificationResult(row.workspace_id, keyVersion, {
    status: "error",
    lastError: POCHTA_UNAVAILABLE_MSG,
    verifiedAt: null,
  });
}

export async function markPochtaRowDead(
  row: OutboxRow,
  store: PochtaHandlerStore,
): Promise<void> {
  if (row.topic === "pochta.geo") {
    await markPochtaGeoDeadIfCurrent(row, store);
    return;
  }
  const shipmentId =
    typeof row.payload?.shipment_id === "string"
      ? row.payload.shipment_id.trim()
      : "";
  if (!shipmentId) return;

  if (row.topic === "pochta.create" && store.failShipment) {
    await store.failShipment(row.workspace_id, shipmentId, "pochta_unavailable");
    return;
  }
  if (row.topic === "pochta.cancel" && store.completeCancel) {
    await store.completeCancel(row.workspace_id, shipmentId, "dead");
  }
}

async function handlePochtaGeo(
  row: OutboxRow,
  store: PochtaHandlerStore,
  fetchImpl: typeof fetch,
  nowMs: number,
  timeoutMs: number,
): Promise<OutboxHandlerResult> {
  const payloadKeyVersion =
    typeof row.payload?.key_version === "string"
      ? row.payload.key_version.trim()
      : "";

  const integration = await store.getPochtaIntegration(row.workspace_id);
  if (
    !payloadKeyVersion ||
    !integration ||
    integration.status === "disabled" ||
    !integration.apiKey ||
    integration.keyVersion !== payloadKeyVersion
  ) {
    return { outcome: "done", note: "stale_or_disabled" };
  }

  const keepErrorOrConnected: "connected" | "error" =
    integration.status === "error" ? "error" : "connected";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let regionsRaw: unknown;
  let districtsRaw: unknown;
  try {
    const regionsRes = await fetchGeoJson(
      fetchImpl,
      "/geo/regions",
      integration.apiKey,
      controller.signal,
    );
    if (regionsRes.kind === "auth_error") {
      await markAuthFailedIfCurrent(store, row.workspace_id, payloadKeyVersion);
      return { outcome: "done", note: `HTTP ${regionsRes.status}` };
    }
    if (regionsRes.kind === "rate_limited") {
      return {
        outcome: "retry",
        error: "HTTP 429",
        retryAfterSec: regionsRes.retryAfterSec,
        countAttempt: false,
      };
    }
    if (regionsRes.kind === "unavailable") {
      await store.applyKeyVerificationResult(
        row.workspace_id,
        payloadKeyVersion,
        {
          status: keepErrorOrConnected,
          lastError: POCHTA_UNAVAILABLE_MSG,
          verifiedAt: null,
        },
      );
      return {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      };
    }
    regionsRaw = regionsRes.data;

    const districtsRes = await fetchGeoJson(
      fetchImpl,
      "/geo/districts",
      integration.apiKey,
      controller.signal,
    );
    if (districtsRes.kind === "auth_error") {
      await markAuthFailedIfCurrent(store, row.workspace_id, payloadKeyVersion);
      return { outcome: "done", note: `HTTP ${districtsRes.status}` };
    }
    if (districtsRes.kind === "rate_limited") {
      return {
        outcome: "retry",
        error: "HTTP 429",
        retryAfterSec: districtsRes.retryAfterSec,
        countAttempt: false,
      };
    }
    if (districtsRes.kind === "unavailable") {
      await store.applyKeyVerificationResult(
        row.workspace_id,
        payloadKeyVersion,
        {
          status: keepErrorOrConnected,
          lastError: POCHTA_UNAVAILABLE_MSG,
          verifiedAt: null,
        },
      );
      return {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      };
    }
    districtsRaw = districtsRes.data;
  } catch {
    await store.applyKeyVerificationResult(
      row.workspace_id,
      payloadKeyVersion,
      {
        status: keepErrorOrConnected,
        lastError: POCHTA_UNAVAILABLE_MSG,
        verifiedAt: null,
      },
    );
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  } finally {
    clearTimeout(timer);
  }

  const parsedRegions = pochtaRegionsResponseSchema.safeParse(regionsRaw);
  const parsedDistricts = pochtaDistrictsResponseSchema.safeParse(districtsRaw);
  if (!parsedRegions.success || !parsedDistricts.success) {
    await store.applyKeyVerificationResult(
      row.workspace_id,
      payloadKeyVersion,
      {
        status: keepErrorOrConnected,
        lastError: POCHTA_UNAVAILABLE_MSG,
        verifiedAt: null,
      },
    );
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  const regions = parsedRegions.data.regions;
  const districts = parsedDistricts.data.districts;
  const activeRegions = regions.filter((r) => r.active);
  const regionIdsWithDistricts = new Set(districts.map((d) => d.region_id));

  if (
    regions.length === 0 ||
    activeRegions.length === 0 ||
    districts.length === 0 ||
    activeRegions.some((r) => !regionIdsWithDistricts.has(r.id))
  ) {
    await store.applyKeyVerificationResult(
      row.workspace_id,
      payloadKeyVersion,
      {
        status: keepErrorOrConnected,
        lastError: POCHTA_UNAVAILABLE_MSG,
        verifiedAt: null,
      },
    );
    return {
      outcome: "retry",
      error: "geo_incomplete",
      countAttempt: true,
    };
  }

  const regionNameById = new Map(regions.map((r) => [r.id, r.name_uz]));
  const nowIso = new Date(nowMs).toISOString();
  const syncRows: PochtaDistrictSyncRow[] = districts.map((d) => ({
    id: d.id,
    region_id: d.region_id,
    region_name: regionNameById.get(d.region_id) ?? null,
    name_uz: d.name_uz,
    kind: d.kind ?? null,
    soato: d.soato ?? null,
    active: d.active,
  }));

  await store.syncDistricts(syncRows, nowIso);
  await store.applyKeyVerificationResult(row.workspace_id, payloadKeyVersion, {
    status: "connected",
    lastError: null,
    verifiedAt: nowIso,
  });

  return { outcome: "done", note: `districts:${syncRows.length}` };
}

type SearchStepResult =
  | {
      kind: "matched";
      shipment: z.infer<typeof pochtaShipmentObjectSchema>;
    }
  | { kind: "empty" }
  | { kind: "mismatch"; detail: string }
  | { kind: "done_result"; result: OutboxHandlerResult };

async function searchShipmentByExternalRef(params: {
  fetchImpl: typeof fetch;
  store: PochtaHandlerStore;
  integration: PochtaIntegrationRecord;
  ship: PochtaShipmentForHandler;
  expectedReceiverPhone: string;
  timeoutMs: number;
}): Promise<SearchStepResult> {
  const { fetchImpl, store, integration, ship, expectedReceiverPhone, timeoutMs } =
    params;

  let res: { status: number; headers: Headers; bodyText: string };
  try {
    res = await fetchAndReadPochta(
      fetchImpl,
      `${POCHTA_BASE_URL}/cabinet/shipments?external_ref=${encodeURIComponent(ship.externalRef)}`,
      {
        method: "GET",
        headers: {
          "X-Api-Key": integration.apiKey!,
          "X-Lang": "uz",
          Accept: "application/json",
        },
      },
      timeoutMs,
    );
  } catch {
    return {
      kind: "done_result",
      result: {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      },
    };
  }

  if (res.status === 401 || res.status === 403) {
    await markAuthFailedIfCurrent(store, ship.workspaceId, integration.keyVersion);
    await store.failShipment?.(ship.workspaceId, ship.id, "auth_failed");
    return {
      kind: "done_result",
      result: { outcome: "done", note: `HTTP ${res.status}` },
    };
  }
  if (res.status === 429) {
    return {
      kind: "done_result",
      result: {
        outcome: "retry",
        error: "HTTP 429",
        retryAfterSec: parseRetryAfterSec(res.headers.get("retry-after")),
        countAttempt: false,
      },
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return {
      kind: "done_result",
      result: {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      },
    };
  }

  let parsed: ReturnType<typeof pochtaSearchEnvelopeSchema.safeParse>;
  try {
    const raw = JSON.parse(res.bodyText) as unknown;
    parsed = pochtaSearchEnvelopeSchema.safeParse(raw);
  } catch {
    return {
      kind: "done_result",
      result: {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      },
    };
  }
  if (!parsed.success) {
    return {
      kind: "done_result",
      result: {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      },
    };
  }

  // Fix #4: external_ref aynan teng va status != cancelled
  const matches = parsed.data.shipments.filter(
    (s) => s.external_ref === ship.externalRef && s.status !== "cancelled",
  );
  if (matches.length === 0) {
    return { kind: "empty" };
  }
  if (matches.length > 1) {
    return { kind: "mismatch", detail: "multiple_matches" };
  }

  const m = matches[0];
  const expectedCodTiyin = BigInt(ship.codTiyin);
  const codMatches =
    Number.isSafeInteger(m.cod_amount) &&
    BigInt(m.cod_amount) * 100n === expectedCodTiyin;
  const testMatches = m.is_test === ship.isTest;

  if (!codMatches || !testMatches) {
    return { kind: "mismatch", detail: "cod_or_test_diff" };
  }

  // Fix #4: attempt_no > 1 bo'lsa manzil va telefon raqamlari ham solishtiriladi
  if (ship.attemptNo > 1) {
    const addrMatches =
      normalizeAddressForCompare(m.receiver_address) ===
      normalizeAddressForCompare(ship.orderAddress);
    const phoneMatches =
      normalizePhoneDigitsForCompare(m.receiver_phone) ===
      normalizePhoneDigitsForCompare(expectedReceiverPhone);
    if (!addrMatches || !phoneMatches) {
      return { kind: "mismatch", detail: "retry_address_or_phone_diff" };
    }
  }

  return { kind: "matched", shipment: m };
}

async function handlePochtaCreate(
  row: OutboxRow,
  store: PochtaHandlerStore,
  fetchImpl: typeof fetch,
  nowFn: () => number,
): Promise<OutboxHandlerResult> {
  if (
    !store.getShipmentForHandler ||
    !store.completeCreate ||
    !store.failShipment
  ) {
    return {
      outcome: "retry",
      error: "pochta.create store metodlari mavjud emas",
      countAttempt: false,
    };
  }

  const shipmentId =
    typeof row.payload?.shipment_id === "string"
      ? row.payload.shipment_id.trim()
      : "";
  if (!shipmentId) {
    return { outcome: "done", note: "missing_shipment_id" };
  }

  // Fix #8: qatorga umumiy 6 s byudjet
  const deadlineMs = nowFn() + POCHTA_ROW_BUDGET_MS;

  // Fix #7 + Item 1 + Item 11: POST dan oldin bazadan qayta o'qish
  const ship = await store.getShipmentForHandler(row.workspace_id, shipmentId);
  if (!ship || ship.state !== "creating") {
    return { outcome: "done", note: "no_longer_creating" };
  }
  if (
    typeof row.payload?.attempt_no === "number" &&
    row.payload.attempt_no !== ship.attemptNo
  ) {
    return { outcome: "done", note: "stale_attempt" };
  }
  if (
    ship.orderStage !== "placed" ||
    ship.orderFulfillmentStatus !== "confirmed"
  ) {
    await store.failShipment(ship.workspaceId, ship.id, "order_not_confirmed");
    return { outcome: "done", note: "order_not_confirmed" };
  }

  if (isErasedPhone(ship.orderCustomerPhone)) {
    await store.failShipment(ship.workspaceId, ship.id, "customer_erased");
    return { outcome: "done", note: "customer_erased" };
  }

  const integration = await store.getPochtaIntegration(row.workspace_id);
  if (!integration || integration.status === "disabled" || !integration.apiKey) {
    await store.failShipment(ship.workspaceId, ship.id, "not_connected");
    return { outcome: "done", note: "not_connected" };
  }

  const codTiyin = BigInt(ship.codTiyin);
  if (codTiyin < 0n || codTiyin % 100n !== 0n) {
    await store.failShipment(ship.workspaceId, ship.id, "cod_mismatch");
    return { outcome: "done", note: "cod_not_whole_uzs" };
  }
  const codAmountUzs = Number(codTiyin / 100n);
  if (!Number.isSafeInteger(codAmountUzs)) {
    await store.failShipment(ship.workspaceId, ship.id, "cod_mismatch");
    return { outcome: "done", note: "cod_unsafe_int" };
  }

  const receiverPhone = formatReceiverPhoneForPochta(ship.orderCustomerPhone);

  if (deadlineMs - nowFn() < POCHTA_MIN_POST_BUDGET_MS) return notStarted();

  const searchStartedMs = nowFn();
  // 1-qadam: avval GET ?external_ref bilan qidirish
  const searchRes = await searchShipmentByExternalRef({
    fetchImpl,
    store,
    integration,
    ship,
    expectedReceiverPhone: receiverPhone,
    timeoutMs: Math.max(500, deadlineMs - nowFn()),
  });

  if (searchRes.kind === "done_result") {
    return searchRes.result;
  }
  if (searchRes.kind === "mismatch") {
    await store.failShipment(ship.workspaceId, ship.id, "ref_mismatch");
    await store.enqueueOpsAlert?.(
      ship.workspaceId,
      ship.orderId,
      "pochta_ref_mismatch",
      searchRes.detail,
    );
    return { outcome: "done", note: searchRes.detail };
  }
  if (searchRes.kind === "matched") {
    const m = searchRes.shipment;
    await store.completeCreate({
      workspaceId: ship.workspaceId,
      shipmentId: ship.id,
      tracking: m.tracking,
      trackingUrl: sanitizeTrackingUrl(m.tracking_url),
      pochtaStatus: m.status,
      remoteUpdatedAt: m.updated_at ?? null,
    });
    return { outcome: "done", note: "adopted_existing" };
  }

  // Fix #8: qidiruvdan keyin 3 s dan kam qolsa POST boshlanmaydi. Vaqtni pochtaning o'zi yegan bo'lsa bu urinish
  // (har doim sekin xizmat cheksiz aylanmasin), sekin bazamiz yegan bo'lsa urinish emas.
  const searchTookMs = nowFn() - searchStartedMs;
  const noTimeForPost = (): OutboxHandlerResult | null => {
    if (deadlineMs - nowFn() >= POCHTA_MIN_POST_BUDGET_MS) return null;
    return searchTookMs > POCHTA_ROW_BUDGET_MS - POCHTA_MIN_POST_BUDGET_MS
      ? { outcome: "retry", error: POCHTA_UNAVAILABLE_MSG, countAttempt: true }
      : notStarted();
  };
  const lateAfterSearch = noTimeForPost();
  if (lateAfterSearch) return lateAfterSearch;

  // Fix #7 + Item 1: POST dan oldin holatni yana bir bor tekshirish
  const freshShip = await store.getShipmentForHandler(
    row.workspace_id,
    shipmentId,
  );
  if (!freshShip || freshShip.state !== "creating") {
    return { outcome: "done", note: "no_longer_creating" };
  }
  if (
    freshShip.orderStage !== "placed" ||
    freshShip.orderFulfillmentStatus !== "confirmed"
  ) {
    await store.failShipment(
      freshShip.workspaceId,
      freshShip.id,
      "order_not_confirmed",
    );
    return { outcome: "done", note: "order_not_confirmed" };
  }

  // Qayta o'qish ham vaqt oladi: yarim soniyalik POST javobsiz qolib, jo'natma ochilgan-ochilmagani noma'lum bo'lardi
  const lateAfterReread = noTimeForPost();
  if (lateAfterReread) return lateAfterReread;

  const description = ship.offerTitle
    ? `${ship.productName} · ${ship.offerTitle}`
    : ship.productName;
  const bodyPayload: Record<string, unknown> = {
    external_ref: ship.externalRef,
    receiver_name: ship.orderCustomerName,
    receiver_phone: receiverPhone,
    receiver_district_id: ship.districtId,
    receiver_address: ship.orderAddress ?? "",
    weight_g: ship.weightG,
    cod_amount: codAmountUzs,
    description: description.slice(0, 200),
    delivery_mode: "courier",
  };
  if (ship.orderComment && ship.orderComment.trim()) {
    bodyPayload.courier_note = ship.orderComment.trim().slice(0, 300);
  }
  if (ship.isTest) {
    bodyPayload.test = true;
  }

  // 2-qadam: POST /cabinet/shipments (Idempotency-Key = <id>:<attempt_no>)
  let res: { status: number; headers: Headers; bodyText: string };
  try {
    res = await fetchAndReadPochta(
      fetchImpl,
      `${POCHTA_BASE_URL}/cabinet/shipments`,
      {
        method: "POST",
        headers: {
          "X-Api-Key": integration.apiKey,
          "X-Lang": "uz",
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": `${ship.id}:${ship.attemptNo}`,
        },
        body: JSON.stringify(bodyPayload),
      },
      Math.max(500, deadlineMs - nowFn()),
    );
  } catch {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  if (res.status === 200 || res.status === 201) {
    let parsed: ReturnType<typeof pochtaSingleEnvelopeSchema.safeParse>;
    try {
      const raw = JSON.parse(res.bodyText) as unknown;
      parsed = pochtaSingleEnvelopeSchema.safeParse(raw);
    } catch {
      return {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      };
    }
    if (!parsed.success) {
      return {
        outcome: "retry",
        error: POCHTA_UNAVAILABLE_MSG,
        countAttempt: true,
      };
    }
    const created = parsed.data.shipment;
    // Fix #10: javobdagi is_test qatordagi bilan solishtiriladi
    if (created.is_test !== ship.isTest) {
      await store.failShipment(ship.workspaceId, ship.id, "test_mode_mismatch");
      await store.enqueueOpsAlert?.(
        ship.workspaceId,
        ship.orderId,
        "pochta_test_mismatch",
        ship.id,
      );
      return { outcome: "done", note: "test_mode_mismatch" };
    }

    await store.completeCreate({
      workspaceId: ship.workspaceId,
      shipmentId: ship.id,
      tracking: created.tracking,
      trackingUrl: sanitizeTrackingUrl(created.tracking_url),
      pochtaStatus: created.status,
      remoteUpdatedAt: created.updated_at ?? null,
    });
    return { outcome: "done", note: `HTTP ${res.status}` };
  }

  if (res.status === 401 || res.status === 403) {
    await markAuthFailedIfCurrent(store, ship.workspaceId, integration.keyVersion);
    await store.failShipment(ship.workspaceId, ship.id, "auth_failed");
    return { outcome: "done", note: `HTTP ${res.status}` };
  }
  if (res.status === 429) {
    return {
      outcome: "retry",
      error: "HTTP 429",
      retryAfterSec: parseRetryAfterSec(res.headers.get("retry-after")),
      countAttempt: false,
    };
  }
  if (res.status >= 500 || res.status < 400) {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  const errText = res.bodyText;
  const errInfo = parsePochtaErrorResponse(errText);

  // Fix #5: 409 duplicate_external_ref dan keyin qidiruv faqat 1 marta
  if (res.status === 409 && errInfo.code === "duplicate_external_ref") {
    const retrySearch = await searchShipmentByExternalRef({
      fetchImpl,
      store,
      integration,
      ship,
      expectedReceiverPhone: receiverPhone,
      timeoutMs: Math.max(500, deadlineMs - nowFn()),
    });
    if (retrySearch.kind === "done_result") {
      return retrySearch.result;
    }
    if (retrySearch.kind === "mismatch") {
      await store.failShipment(ship.workspaceId, ship.id, "ref_mismatch");
      await store.enqueueOpsAlert?.(
        ship.workspaceId,
        ship.orderId,
        "pochta_ref_mismatch",
        retrySearch.detail,
      );
      return { outcome: "done", note: retrySearch.detail };
    }
    if (retrySearch.kind === "matched") {
      const m = retrySearch.shipment;
      await store.completeCreate({
        workspaceId: ship.workspaceId,
        shipmentId: ship.id,
        tracking: m.tracking,
        trackingUrl: sanitizeTrackingUrl(m.tracking_url),
        pochtaStatus: m.status,
        remoteUpdatedAt: m.updated_at ?? null,
      });
      return { outcome: "done", note: "adopted_after_409" };
    }
    // Faqat bekor qilingani topilsa yoki hech narsa topilmasa: failed 'ref_taken'
    await store.failShipment(ship.workspaceId, ship.id, "ref_taken");
    return { outcome: "done", note: "ref_taken" };
  }

  // Logga faqat status, code va field nomlari chiqadi (text / raw error emas)
  if (errInfo.fieldNames.length > 0) {
    console.warn("[pochta.create] 4xx", {
      status: res.status,
      code: errInfo.code,
      fields: errInfo.fieldNames,
    });
  }

  const safeCode =
    errInfo.code && KNOWN_POCHTA_4XX_CODES.has(errInfo.code)
      ? errInfo.code
      : "bad_request";
  await store.failShipment(ship.workspaceId, ship.id, safeCode);
  return { outcome: "done", note: `${res.status}:${safeCode}` };
}

async function handlePochtaCancel(
  row: OutboxRow,
  store: PochtaHandlerStore,
  fetchImpl: typeof fetch,
  nowFn: () => number,
): Promise<OutboxHandlerResult> {
  if (!store.getShipmentForHandler || !store.completeCancel) {
    return {
      outcome: "retry",
      error: "pochta.cancel store metodlari mavjud emas",
      countAttempt: false,
    };
  }

  const shipmentId =
    typeof row.payload?.shipment_id === "string"
      ? row.payload.shipment_id.trim()
      : "";
  if (!shipmentId) {
    return { outcome: "done", note: "missing_shipment_id" };
  }

  const deadlineMs = nowFn() + POCHTA_ROW_BUDGET_MS;
  const ship = await store.getShipmentForHandler(row.workspace_id, shipmentId);
  if (!ship || ship.state !== "active" || !ship.tracking) {
    return { outcome: "done", note: "no_longer_active" };
  }

  const integration = await store.getPochtaIntegration(row.workspace_id);
  if (!integration || integration.status === "disabled" || !integration.apiKey) {
    await store.completeCancel(ship.workspaceId, ship.id, "dead");
    return { outcome: "done", note: "not_connected" };
  }

  if (deadlineMs - nowFn() < POCHTA_MIN_POST_BUDGET_MS) return notStarted();

  let res: { status: number; headers: Headers; bodyText: string };
  try {
    res = await fetchAndReadPochta(
      fetchImpl,
      `${POCHTA_BASE_URL}/cabinet/shipments/${encodeURIComponent(ship.tracking)}/cancel`,
      {
        method: "POST",
        headers: {
          "X-Api-Key": integration.apiKey,
          "X-Lang": "uz",
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ reason: POCHTA_CANCEL_REASON }),
      },
      Math.max(500, deadlineMs - nowFn()),
    );
  } catch {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  if (res.status >= 200 && res.status < 300) {
    await store.completeCancel(ship.workspaceId, ship.id, "cancelled");
    return { outcome: "done", note: `HTTP ${res.status}` };
  }
  if (res.status === 401 || res.status === 403) {
    await markAuthFailedIfCurrent(store, ship.workspaceId, integration.keyVersion);
    await store.completeCancel(ship.workspaceId, ship.id, "dead");
    return { outcome: "done", note: `HTTP ${res.status}` };
  }
  if (res.status === 429) {
    return {
      outcome: "retry",
      error: "HTTP 429",
      retryAfterSec: parseRetryAfterSec(res.headers.get("retry-after")),
      countAttempt: false,
    };
  }
  if (res.status === 409) {
    const errInfo = parsePochtaErrorResponse(res.bodyText);
    if (errInfo.code === "already_cancelled") {
      await store.completeCancel(ship.workspaceId, ship.id, "cancelled");
      return { outcome: "done", note: "already_cancelled" };
    }
    if (errInfo.code === "not_cancellable") {
      // Item 4: sinov jo'natmasi not_cancellable bo'lsa ham baribir cancelled
      await store.completeCancel(
        ship.workspaceId,
        ship.id,
        ship.isTest ? "cancelled" : "not_cancellable",
      );
      return { outcome: "done", note: "not_cancellable" };
    }
    await store.completeCancel(ship.workspaceId, ship.id, "dead");
    return { outcome: "done", note: `409:${errInfo.code ?? "other"}` };
  }
  if (res.status >= 500) {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  await store.completeCancel(ship.workspaceId, ship.id, "dead");
  return { outcome: "done", note: `HTTP ${res.status}` };
}

async function handlePochtaSync(
  row: OutboxRow,
  store: PochtaHandlerStore,
  fetchImpl: typeof fetch,
  nowFn: () => number,
): Promise<OutboxHandlerResult> {
  if (!store.getShipmentForHandler || !store.applyStatus) {
    return {
      outcome: "retry",
      error: "pochta.sync store metodlari mavjud emas",
      countAttempt: false,
    };
  }

  const shipmentId =
    typeof row.payload?.shipment_id === "string"
      ? row.payload.shipment_id.trim()
      : "";
  if (!shipmentId) {
    return { outcome: "done", note: "missing_shipment_id" };
  }

  const deadlineMs = nowFn() + POCHTA_ROW_BUDGET_MS;
  const ship = await store.getShipmentForHandler(row.workspace_id, shipmentId);
  if (!ship || !ship.tracking) {
    return { outcome: "done", note: "no_tracking" };
  }

  const integration = await store.getPochtaIntegration(row.workspace_id);
  if (!integration || integration.status === "disabled" || !integration.apiKey) {
    return { outcome: "done", note: "not_connected" };
  }

  if (deadlineMs - nowFn() < POCHTA_MIN_POST_BUDGET_MS) return notStarted();

  let res: { status: number; headers: Headers; bodyText: string };
  try {
    res = await fetchAndReadPochta(
      fetchImpl,
      `${POCHTA_BASE_URL}/cabinet/shipments/${encodeURIComponent(ship.tracking)}`,
      {
        method: "GET",
        headers: {
          "X-Api-Key": integration.apiKey,
          "X-Lang": "uz",
          Accept: "application/json",
        },
      },
      Math.max(500, deadlineMs - nowFn()),
    );
  } catch {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  // API #5: sync'da 404 -> buyurtma va state o'zgarmaydi, error_code = 'remote_not_found', ops alert 1 marta, outbox done
  if (res.status === 404) {
    await store.markRemoteNotFound?.(
      ship.workspaceId,
      ship.orderId,
      ship.id,
      new Date(nowFn()).toISOString(),
    );
    return { outcome: "done", note: "remote_not_found" };
  }
  if (res.status === 401 || res.status === 403) {
    await markAuthFailedIfCurrent(store, ship.workspaceId, integration.keyVersion);
    return { outcome: "done", note: `HTTP ${res.status}` };
  }
  if (res.status === 429) {
    return {
      outcome: "retry",
      error: "HTTP 429",
      retryAfterSec: parseRetryAfterSec(res.headers.get("retry-after")),
      countAttempt: false,
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  let parsed: ReturnType<typeof pochtaSingleEnvelopeSchema.safeParse>;
  try {
    const raw = JSON.parse(res.bodyText) as unknown;
    parsed = pochtaSingleEnvelopeSchema.safeParse(raw);
  } catch {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }
  if (!parsed.success) {
    return {
      outcome: "retry",
      error: POCHTA_UNAVAILABLE_MSG,
      countAttempt: true,
    };
  }

  const s = parsed.data.shipment;
  const partialAt = parsed.data.partial_at ?? null;
  const codAmountUzs = Number.isSafeInteger(s.cod_amount)
    ? s.cod_amount
    : Math.trunc(s.cod_amount);

  try {
    await store.applyStatus({
      workspaceId: ship.workspaceId,
      shipmentId: ship.id,
      pochtaStatus: s.status,
      remoteIsTest: s.is_test,
      remoteUpdatedAt: s.updated_at ?? null,
      codAmountUzs,
      partialAt,
      attemptCount: s.attempt_count ?? null,
      trackingUrl: sanitizeTrackingUrl(s.tracking_url),
    });
    return { outcome: "done", note: `status:${s.status}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("PAYMENT_IN_PROGRESS")) {
      return {
        outcome: "retry",
        error: "payment_in_progress",
        countAttempt: true,
      };
    }
    throw err;
  }
}

/** Baza sekinligi qatorning 6 soniyasini yeb qo'ydi: so'rov boshlanmaydi, bu urinish emas. */
function notStarted(): OutboxHandlerResult {
  return {
    outcome: "retry",
    error: "Vaqt yetmadi, so'rov yuborilmadi",
    retryAfterSec: 60,
    countAttempt: false,
    leaveLocked: true,
  };
}

export async function handlePochtaOutbox(
  row: OutboxRow,
  deps: PochtaHandlerDeps = {},
): Promise<OutboxHandlerResult> {
  const store = deps.store ?? createSupabasePochtaStore();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowFn = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? POCHTA_GEO_TIMEOUT_MS;

  if (row.topic === "pochta.geo") {
    return handlePochtaGeo(row, store, fetchImpl, nowFn(), timeoutMs);
  }
  if (row.topic === "pochta.create") {
    return handlePochtaCreate(row, store, fetchImpl, nowFn);
  }
  if (row.topic === "pochta.cancel") {
    return handlePochtaCancel(row, store, fetchImpl, nowFn);
  }
  if (row.topic === "pochta.sync") {
    return handlePochtaSync(row, store, fetchImpl, nowFn);
  }

  return {
    outcome: "retry",
    error: `Handler mavjud emas: ${row.topic}`,
    countAttempt: false,
  };
}
