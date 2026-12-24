import { z } from "zod";
import type { AgentTranscriptTurn } from "@/lib/agent/call-view";
import type { AgentVariables, GapiAgentPayload } from "@/lib/agent/definition";

export const GAPI_BASE_URL = "https://console.gapi.uz";
export const GAPI_REQUEST_TIMEOUT_MS = 6_000;
export const GAPI_MAX_RESPONSE_BYTES = 64 * 1024; // 64 KB

const SAFE_ERROR_CODE_RE = /^[a-z0-9_]{1,64}$/;

const gapiLineSchema = z
  .object({
    id: z.string().min(1),
    number: z.string().min(1),
    registration: z.string().nullable().optional(),
  })
  .passthrough();

const gapiLinesResponseSchema = z
  .object({
    lines: z.array(gapiLineSchema),
  })
  .passthrough();

const gapiAgentSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().optional(),
  })
  .passthrough();

const gapiAgentWrappedSchema = z
  .object({
    agent: gapiAgentSummarySchema,
  })
  .passthrough();

const gapiAgentsEnvelopeSchema = z
  .object({
    agents: z.array(gapiAgentSummarySchema),
  })
  .passthrough();

const gapiCallSchema = z
  .object({
    id: z.string().min(1),
    room: z.string().nullable().optional(),
    status: z.string().min(1),
    started_at: z.string().nullable().optional(),
    ended_at: z.string().nullable().optional(),
    duration_seconds: z.number().nullable().optional(),
    end_reason: z.string().nullable().optional(),
    outcome: z.string().nullable().optional(),
    charged_g: z.number().nullable().optional(),
    recording: z.boolean().optional(),
    transcript: z.boolean().optional(),
  })
  .passthrough();

const gapiCallWrappedSchema = z
  .object({
    call: gapiCallSchema,
    room: z.string().nullable().optional(),
    replayed: z.boolean().optional(),
  })
  .passthrough();

const gapiTranscriptSchema = z.object({
  turns: z.array(z.object({ role: z.string(), text: z.string().optional() }).passthrough()).nullable(),
});

const TRANSCRIPT_MAX_CHARS = 12_000;

const gapiErrorBodySchema = z
  .object({
    error: z.string().optional(),
  })
  .passthrough();

export interface GapiLine {
  id: string;
  number: string;
  registration: string | null;
}

export interface GapiAgentSummary {
  id: string;
  name: string | null;
}

export interface GapiCallObject {
  id: string;
  room: string | null;
  status: string;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  endReason: string | null;
  outcome: string | null;
  chargedG: number | null;
  replayed?: boolean;
}

export type GapiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      kind: "http" | "timeout" | "network" | "invalid_response";
      status: number | null;
      code: string | null;
      retryAfterSec: number | null;
    };

function parseRetryAfterSec(headerValue: string | null): number | null {
  if (!headerValue) return null;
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
  return null;
}

function parseErrorCodeOnly(bodyText: string): string | null {
  try {
    const parsed = gapiErrorBodySchema.safeParse(JSON.parse(bodyText));
    if (!parsed.success || !parsed.data.error) return null;
    const raw = parsed.data.error.trim().toLowerCase();
    // hint HECH QACHON olinmaydi va saqlanmaydi
    return SAFE_ERROR_CODE_RE.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

async function readBoundedText(
  response: Response,
  maxBytes = GAPI_MAX_RESPONSE_BYTES,
): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;

  if (response.body) {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("response_too_large");
      }
      chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  }

  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error("response_too_large");
  }
  return text;
}

async function fetchGapiRaw(params: {
  fetchImpl: typeof fetch;
  token: string;
  method: "GET" | "POST" | "PUT";
  path: string;
  body?: unknown;
  idempotencyKey?: string;
  timeoutMs: number;
}): Promise<GapiResult<unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, params.timeoutMs),
  );

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${params.token}`,
      Accept: "application/json",
    };
    if (params.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (params.idempotencyKey) {
      headers["Idempotency-Key"] = params.idempotencyKey;
    }

    const res = await params.fetchImpl(`${GAPI_BASE_URL}${params.path}`, {
      method: params.method,
      headers,
      body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
      redirect: "manual",
      signal: controller.signal,
    });

    const bodyText = await readBoundedText(res);

    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        kind: "http",
        status: res.status,
        code: parseErrorCodeOnly(bodyText),
        retryAfterSec: parseRetryAfterSec(res.headers.get("retry-after")),
      };
    }

    if (!bodyText.trim()) {
      return { ok: true, status: res.status, data: null };
    }

    let json: unknown;
    try {
      json = JSON.parse(bodyText);
    } catch {
      return {
        ok: false,
        kind: "invalid_response",
        status: res.status,
        code: "invalid_json",
        retryAfterSec: null,
      };
    }

    return { ok: true, status: res.status, data: json };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        kind: "timeout",
        status: null,
        code: "timeout",
        retryAfterSec: null,
      };
    }
    if (err instanceof Error && err.message === "response_too_large") {
      return {
        ok: false,
        kind: "invalid_response",
        status: null,
        code: "response_too_large",
        retryAfterSec: null,
      };
    }
    return {
      ok: false,
      kind: "network",
      status: null,
      code: "network_error",
      retryAfterSec: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeCall(
  raw: z.infer<typeof gapiCallSchema>,
  topRoom?: string | null,
  replayed?: boolean,
): GapiCallObject {
  const room =
    (typeof raw.room === "string" && raw.room.trim() ? raw.room.trim() : null) ??
    (typeof topRoom === "string" && topRoom.trim() ? topRoom.trim() : null);

  return {
    id: raw.id,
    room,
    status: raw.status.trim().toLowerCase(),
    startedAt: raw.started_at ?? null,
    endedAt: raw.ended_at ?? null,
    durationSeconds:
      typeof raw.duration_seconds === "number" &&
      Number.isFinite(raw.duration_seconds)
        ? raw.duration_seconds
        : null,
    endReason:
      typeof raw.end_reason === "string" && raw.end_reason.trim()
        ? raw.end_reason.trim().toLowerCase()
        : null,
    outcome:
      typeof raw.outcome === "string" && raw.outcome.trim()
        ? raw.outcome.trim().toLowerCase()
        : null,
    chargedG:
      typeof raw.charged_g === "number" && Number.isFinite(raw.charged_g)
        ? raw.charged_g
        : null,
    ...(replayed !== undefined ? { replayed } : {}),
  };
}

export interface GapiClientOptions {
  fetchImpl?: typeof fetch;
  /** Funksiya berilsa, har so'rov oldidan qolgan vaqt so'raladi (umumiy deadline). */
  timeoutMs?: number | (() => number);
}

export function createGapiClient(options?: GapiClientOptions) {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const limit = options?.timeoutMs ?? GAPI_REQUEST_TIMEOUT_MS;
  const timeoutMs = () => (typeof limit === "function" ? limit() : limit);

  return {
    async listLines(token: string): Promise<GapiResult<GapiLine[]>> {
      const res = await fetchGapiRaw({
        fetchImpl,
        token,
        method: "GET",
        path: "/v1/voice/lines",
        timeoutMs: timeoutMs(),
      });
      if (!res.ok) return res;

      const parsed = gapiLinesResponseSchema.safeParse(res.data);
      if (!parsed.success) {
        return {
          ok: false,
          kind: "invalid_response",
          status: res.status,
          code: "invalid_lines_response",
          retryAfterSec: null,
        };
      }

      return {
        ok: true,
        status: res.status,
        data: parsed.data.lines.map((l) => ({
          id: l.id,
          number: l.number,
          registration:
            typeof l.registration === "string" && l.registration.trim()
              ? l.registration.trim()
              : null,
        })),
      };
    },

    async listAgents(token: string): Promise<GapiResult<GapiAgentSummary[]>> {
      const res = await fetchGapiRaw({
        fetchImpl,
        token,
        method: "GET",
        path: "/v1/voice/agents",
        timeoutMs: timeoutMs(),
      });
      if (!res.ok) return res;

      const asArr = z.array(gapiAgentSummarySchema).safeParse(res.data);
      if (asArr.success) {
        return {
          ok: true,
          status: res.status,
          data: asArr.data.map((a) => ({
            id: a.id,
            name: a.name ?? null,
          })),
        };
      }

      const asObj = gapiAgentsEnvelopeSchema.safeParse(res.data);
      if (asObj.success) {
        return {
          ok: true,
          status: res.status,
          data: asObj.data.agents.map((a) => ({
            id: a.id,
            name: a.name ?? null,
          })),
        };
      }

      return {
        ok: false,
        kind: "invalid_response",
        status: res.status,
        code: "invalid_agents_response",
        retryAfterSec: null,
      };
    },

    async createAgent(
      token: string,
      payload: GapiAgentPayload,
    ): Promise<GapiResult<{ id: string }>> {
      const res = await fetchGapiRaw({
        fetchImpl,
        token,
        method: "POST",
        path: "/v1/voice/agents",
        body: payload,
        timeoutMs: timeoutMs(),
      });
      if (!res.ok) return res;

      const flat = gapiAgentSummarySchema.safeParse(res.data);
      if (flat.success) {
        return { ok: true, status: res.status, data: { id: flat.data.id } };
      }

      const wrapped = gapiAgentWrappedSchema.safeParse(res.data);
      if (wrapped.success) {
        return {
          ok: true,
          status: res.status,
          data: { id: wrapped.data.agent.id },
        };
      }

      return {
        ok: false,
        kind: "invalid_response",
        status: res.status,
        code: "invalid_agent_response",
        retryAfterSec: null,
      };
    },

    async updateAgent(
      token: string,
      agentId: string,
      payload: GapiAgentPayload,
    ): Promise<GapiResult<{ id: string }>> {
      const res = await fetchGapiRaw({
        fetchImpl,
        token,
        method: "PUT",
        path: `/v1/voice/agents/${encodeURIComponent(agentId)}`,
        body: payload,
        timeoutMs: timeoutMs(),
      });
      if (!res.ok) return res;

      if (res.data == null) {
        return { ok: true, status: res.status, data: { id: agentId } };
      }
      const flat = gapiAgentSummarySchema.safeParse(res.data);
      if (flat.success) {
        return { ok: true, status: res.status, data: { id: flat.data.id } };
      }
      const wrapped = gapiAgentWrappedSchema.safeParse(res.data);
      if (wrapped.success) {
        return {
          ok: true,
          status: res.status,
          data: { id: wrapped.data.agent.id },
        };
      }
      return { ok: true, status: res.status, data: { id: agentId } };
    },

    async createCall(
      token: string,
      params: {
        agentId: string;
        to: string;
        from: string;
        variables: AgentVariables;
        idempotencyKey: string;
      },
    ): Promise<GapiResult<GapiCallObject>> {
      const res = await fetchGapiRaw({
        fetchImpl,
        token,
        method: "POST",
        path: "/v1/voice/calls",
        body: {
          agent_id: params.agentId,
          to: params.to,
          from: params.from,
          variables: params.variables,
        },
        idempotencyKey: params.idempotencyKey,
        timeoutMs: timeoutMs(),
      });
      if (!res.ok) return res;

      const wrapped = gapiCallWrappedSchema.safeParse(res.data);
      if (wrapped.success) {
        return {
          ok: true,
          status: res.status,
          data: normalizeCall(
            wrapped.data.call,
            wrapped.data.room ?? null,
            wrapped.data.replayed,
          ),
        };
      }

      const flat = gapiCallSchema.safeParse(res.data);
      if (flat.success) {
        return {
          ok: true,
          status: res.status,
          data: normalizeCall(flat.data),
        };
      }

      return {
        ok: false,
        kind: "invalid_response",
        status: res.status,
        code: "invalid_call_response",
        retryAfterSec: null,
      };
    },

    async getCall(
      token: string,
      callId: string,
    ): Promise<GapiResult<GapiCallObject>> {
      const res = await fetchGapiRaw({
        fetchImpl,
        token,
        method: "GET",
        path: `/v1/voice/calls/${encodeURIComponent(callId)}`,
        timeoutMs: timeoutMs(),
      });
      if (!res.ok) return res;

      const flat = gapiCallSchema.safeParse(res.data);
      if (flat.success) {
        return {
          ok: true,
          status: res.status,
          data: normalizeCall(flat.data),
        };
      }

      const wrapped = gapiCallWrappedSchema.safeParse(res.data);
      if (wrapped.success) {
        return {
          ok: true,
          status: res.status,
          data: normalizeCall(wrapped.data.call, wrapped.data.room ?? null),
        };
      }

      return {
        ok: false,
        kind: "invalid_response",
        status: res.status,
        code: "invalid_call_response",
        retryAfterSec: null,
      };
    },

    /** GAPI rollari: agent, caller (mijoz), event, function. Oxirgi ikkitasi kartaga kerak emas. */
    async getTranscript(
      token: string,
      callId: string,
    ): Promise<GapiResult<AgentTranscriptTurn[]>> {
      const res = await fetchGapiRaw({
        fetchImpl,
        token,
        method: "GET",
        path: `/v1/voice/calls/${encodeURIComponent(callId)}/transcript`,
        timeoutMs: timeoutMs(),
      });
      if (!res.ok) return res;

      const parsed = gapiTranscriptSchema.safeParse(res.data);
      if (!parsed.success) {
        return {
          ok: false,
          kind: "invalid_response",
          status: res.status,
          code: "invalid_transcript_response",
          retryAfterSec: null,
        };
      }

      const turns: AgentTranscriptTurn[] = [];
      let left = TRANSCRIPT_MAX_CHARS;
      for (const turn of parsed.data.turns ?? []) {
        const text = turn.text?.replaceAll("\u0000", "").trim().slice(0, left);
        if (!text || (turn.role !== "agent" && turn.role !== "caller")) continue;
        turns.push({ role: turn.role === "agent" ? "agent" : "customer", text });
        left -= text.length;
        if (left <= 0) break;
      }
      return { ok: true, status: res.status, data: turns };
    },
  };
}
