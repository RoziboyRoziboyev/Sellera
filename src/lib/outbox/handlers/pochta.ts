import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import type { OsonPochtaVaultSecret } from "@/lib/integrations/oson-pochta-service";
import type {
  OutboxHandlerResult,
  OutboxRow,
} from "@/lib/outbox/handlers/telegram";
import { readJsonSecret } from "@/lib/secrets/vault";

export const POCHTA_BASE_URL = "https://osonpochta.uz/api/v1";
export const SUPPORTED_POCHTA_OUTBOX_TOPICS = ["pochta.geo"] as const;
export const POCHTA_GEO_TIMEOUT_MS = 6_000;
export const POCHTA_GEO_MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MB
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

async function readBoundedJson(response: Response): Promise<unknown> {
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
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    return JSON.parse(text) as unknown;
  }

  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > POCHTA_GEO_MAX_RESPONSE_BYTES) {
    throw new Error("response_too_large");
  }
  return JSON.parse(text) as unknown;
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

  const data = await readBoundedJson(res);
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

export async function handlePochtaOutbox(
  row: OutboxRow,
  deps: PochtaHandlerDeps = {},
): Promise<OutboxHandlerResult> {
  if (row.topic !== "pochta.geo") {
    return {
      outcome: "retry",
      error: `Handler mavjud emas: ${row.topic}`,
      countAttempt: false,
    };
  }

  const store = deps.store ?? createSupabasePochtaStore();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowMs = (deps.now ?? Date.now)();
  const timeoutMs = deps.timeoutMs ?? POCHTA_GEO_TIMEOUT_MS;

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
      await store.applyKeyVerificationResult(
        row.workspace_id,
        payloadKeyVersion,
        {
          status: "error",
          lastError: POCHTA_INVALID_KEY_MSG,
          verifiedAt: null,
        },
      );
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
      await store.applyKeyVerificationResult(
        row.workspace_id,
        payloadKeyVersion,
        {
          status: "error",
          lastError: POCHTA_INVALID_KEY_MSG,
          verifiedAt: null,
        },
      );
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
