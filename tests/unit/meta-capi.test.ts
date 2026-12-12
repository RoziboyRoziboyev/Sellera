import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeCapiValue,
  DEFAULT_META_GRAPH_VERSION,
  formatFbc,
  getMetaGraphVersion,
  hashNameParts,
  hashPhone,
  hashSha256,
  parseMetaCapiConfig,
} from "@/lib/integrations/meta-capi";
import { buildPixelMonetaryParams } from "@/lib/integrations/meta-currency";
import { fromSoum } from "@/lib/money";
import {
  handleCapiOutbox,
  type CapiEventRecord,
  type CapiHandlerStore,
  type CapiOrderBundle,
} from "@/lib/outbox/handlers/capi";
import { SUPPORTED_OUTBOX_TOPICS, type OutboxRow } from "@/lib/outbox/handlers/telegram";

function sha256(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

function makeBundle(
  overrides: {
    pixelId?: string | null;
    accessToken?: string | null;
    config?: unknown;
    paymentStatus?: "unpaid" | "partially_paid" | "paid" | "refunded";
    fbc?: string | null;
    fbclid?: string | null;
    fbp?: string | null;
    createdAt?: string;
  } = {},
): CapiOrderBundle {
  return {
    workspace: {
      id: "22222222-2222-4222-8222-222222222222",
      metaPixelId:
        "pixelId" in overrides ? (overrides.pixelId ?? null) : "123456789012345",
    },
    integration:
      overrides.accessToken === null
        ? null
        : {
            config: overrides.config ?? { currency: "UZS" },
            accessToken: overrides.accessToken ?? "meta-test-token-secret",
          },
    order: {
      id: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      customerId: "44444444-4444-4444-8444-444444444444",
      productId: "33333333-3333-4333-8333-333333333333",
      paymentStatus: overrides.paymentStatus ?? "paid",
      subtotalTiyin: "39800000",
      prepayTiyin: "5000000",
      paidTiyin: overrides.paymentStatus === "partially_paid" ? "5000000" : "35820000",
      totalTiyin: "35820000",
      customerName: "  ALISHER ",
      customerPhone: "998901234567",
      clientIp: "198.51.100.10",
      clientUserAgent: "Mozilla/5.0 TestAgent",
      landingUrl: "https://sellera.uz/shop/watch?utm_source=fb",
      fbclid: "fbclid" in overrides ? (overrides.fbclid ?? null) : "IwAR0test",
      fbc: "fbc" in overrides ? (overrides.fbc ?? null) : null,
      fbp: "fbp" in overrides ? (overrides.fbp ?? null) : "fb.1.1700000000000.999",
      createdAt: overrides.createdAt ?? "2026-12-06T10:00:00.000Z",
    },
  };
}

function makeRow(overrides: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: 1,
    workspace_id: "22222222-2222-4222-8222-222222222222",
    topic: "capi.send",
    order_id: "11111111-1111-4111-8111-111111111111",
    payload: {
      order_id: "11111111-1111-4111-8111-111111111111",
      event_name: "Purchase",
    },
    dedupe_key: "capi:Purchase:11111111-1111-4111-8111-111111111111",
    status: "processing",
    attempts: 0,
    next_attempt_at: "2026-12-06T10:05:00.000Z",
    locked_until: null,
    last_error: null,
    created_at: "2026-12-06T10:05:00.000Z",
    ...overrides,
  };
}

function makeStore(
  bundle: CapiOrderBundle | null,
  existing: CapiEventRecord | null = null,
) {
  const upsertCapiEvent = vi.fn().mockResolvedValue(undefined);
  const store: CapiHandlerStore = {
    getCapiOrderBundle: vi.fn().mockResolvedValue(bundle),
    getExistingCapiEvent: vi.fn().mockResolvedValue(existing),
    upsertCapiEvent,
  };
  return { store, upsertCapiEvent };
}

describe("M7 — Meta CAPI hashing, fbc, currency & handler", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("includes capi.send in SUPPORTED_OUTBOX_TOPICS and defaults Graph version to v27.0", () => {
    expect(SUPPORTED_OUTBOX_TOPICS).toContain("capi.send");
    expect(SUPPORTED_OUTBOX_TOPICS).not.toContain("crm.upsert");
    expect(DEFAULT_META_GRAPH_VERSION).toBe("v27.0");
    expect(getMetaGraphVersion()).toBe("v27.0");
  });

  it("hashes user_data fields (ph, fn, ln, external_id, country) and formats fbc with order created_at ms", () => {
    expect(hashPhone("+998 90 123 45 67")).toBe(sha256("998901234567"));
    expect(hashNameParts("Ali Valiyev")).toEqual({
      fn: sha256("ali"),
      ln: sha256("valiyev"),
    });
    expect(hashNameParts("Ali")).toEqual({ fn: sha256("ali") });
    expect(hashNameParts("  ali  ")).toEqual({ fn: sha256("ali") });
    expect(hashSha256("uz")).toBe(sha256("uz"));

    const orderMs = Date.parse("2026-12-06T10:00:00.123Z");
    expect(formatFbc("fb.1.1700.existing", "IwAR_ignored", orderMs)).toBe(
      "fb.1.1700.existing",
    );
    expect(formatFbc(null, "IwAR_new", orderMs)).toBe(`fb.1.${orderMs}.IwAR_new`);
    expect(formatFbc(null, null, orderMs)).toBeUndefined();
  });

  it("computes UZS and USD currency values and rejects USD without rate", () => {
    expect(computeCapiValue(35820000n, { currency: "UZS" })).toEqual({
      ok: true,
      currency: "UZS",
      value: 358200,
    });
    expect(
      computeCapiValue(35820000n, { currency: "USD", usd_rate_uzs: 12800 }),
    ).toEqual({
      ok: true,
      currency: "USD",
      value: 27.98,
    });
    expect(computeCapiValue(35820000n, { currency: "USD" }).ok).toBe(false);
  });

  it("sends M5 Purchase payload (without event_id/event_time in outbox) to Graph v27.0 and saves fbtrace_id", async () => {
    const { store, upsertCapiEvent } = makeStore(makeBundle());
    const nowMs = Date.parse("2026-12-06T10:06:00.000Z");

    let calledUrl = "";
    let sentBody: Record<string, unknown> = {};
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calledUrl = url;
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({ events_received: 1, fbtrace_id: "trace_123" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const res = await handleCapiOutbox(makeRow(), {
      store,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => nowMs,
      testEventCode: "TEST999",
    });

    expect(res).toEqual({ outcome: "done" });
    expect(calledUrl).toBe(
      "https://graph.facebook.com/v27.0/123456789012345/events",
    );
    expect(sentBody.test_event_code).toBe("TEST999");

    const ev = (sentBody.data as Array<Record<string, unknown>>)[0]!;
    expect(ev.event_name).toBe("Purchase");
    expect(ev.event_id).toBe("11111111-1111-4111-8111-111111111111:Purchase");
    expect(ev.event_time).toBe(
      Math.floor(Date.parse("2026-12-06T10:05:00.000Z") / 1000),
    );
    expect(ev.action_source).toBe("website");
    expect(ev.event_source_url).toBe("https://sellera.uz/shop/watch?utm_source=fb");
    expect(ev.custom_data).toEqual({
      currency: "UZS",
      value: 358200,
      content_ids: ["33333333-3333-4333-8333-333333333333"],
      content_type: "product",
      order_id: "11111111-1111-4111-8111-111111111111",
    });
    expect(ev.user_data).toEqual({
      ph: [sha256("998901234567")],
      fn: [sha256("alisher")],
      external_id: [sha256("44444444-4444-4444-8444-444444444444")],
      country: [sha256("uz")],
      client_ip_address: "198.51.100.10",
      client_user_agent: "Mozilla/5.0 TestAgent",
      fbc: `fb.1.${Date.parse("2026-12-06T10:00:00.000Z")}.IwAR0test`,
      fbp: "fb.1.1700000000000.999",
    });
    expect(upsertCapiEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: "sent", fbtraceId: "trace_123" }),
    );
  });

  it("omits test_event_code when empty and uses Lead subtotal / Prepaid paid amount", async () => {
    const { store } = makeStore(
      makeBundle({ paymentStatus: "partially_paid" }),
    );
    let sentBody: Record<string, unknown> = {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
    });

    await handleCapiOutbox(
      makeRow({
        payload: {
          order_id: "11111111-1111-4111-8111-111111111111",
          event_name: "Lead",
        },
      }),
      {
        store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => Date.parse("2026-12-06T10:06:00.000Z"),
        testEventCode: "",
      },
    );
    expect("test_event_code" in sentBody).toBe(false);
    expect(
      ((sentBody.data as Array<Record<string, unknown>>)[0]?.custom_data as Record<string, unknown>)
        ?.value,
    ).toBe(398000);

    await handleCapiOutbox(
      makeRow({
        payload: {
          order_id: "11111111-1111-4111-8111-111111111111",
          event_name: "Prepaid",
        },
      }),
      {
        store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => Date.parse("2026-12-06T10:06:00.000Z"),
        testEventCode: "",
      },
    );
    expect(
      ((sentBody.data as Array<Record<string, unknown>>)[0]?.custom_data as Record<string, unknown>)
        ?.value,
    ).toBe(50000);
  });

  it("skips: >7 days old, missing pixel/token, missing USD rate, COD Purchase, and already sent", async () => {
    const nowMs = Date.parse("2026-12-06T10:06:00.000Z");
    const fetchMock = vi.fn();

    // 1. Already sent
    const s1 = makeStore(makeBundle(), {
      status: "sent",
      event_id: "11111111-1111-4111-8111-111111111111:Purchase",
      fbtrace_id: "old",
    });
    expect(
      await handleCapiOutbox(makeRow(), {
        store: s1.store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => nowMs,
      }),
    ).toEqual({ outcome: "done", note: "already_sent" });

    // 2. >7 days old
    const s2 = makeStore(makeBundle());
    expect(
      await handleCapiOutbox(
        makeRow({ created_at: "2026-11-28T00:00:00.000Z" }),
        {
          store: s2.store,
          fetchImpl: fetchMock as unknown as typeof fetch,
          now: () => nowMs,
        },
      ),
    ).toEqual({ outcome: "done", note: "skipped:too_old" });

    // 3. Missing pixel / token
    const s3 = makeStore(makeBundle({ pixelId: null }));
    expect(
      await handleCapiOutbox(makeRow(), {
        store: s3.store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => nowMs,
      }),
    ).toEqual({ outcome: "done", note: "skipped:not_configured" });

    // 4. COD Purchase (unpaid)
    const s4 = makeStore(makeBundle({ paymentStatus: "unpaid" }));
    expect(
      await handleCapiOutbox(makeRow(), {
        store: s4.store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => nowMs,
      }),
    ).toEqual({ outcome: "done", note: "skipped:unpaid_purchase" });

    // 5. USD without rate
    const s5 = makeStore(makeBundle({ config: { currency: "USD" } }));
    expect(
      await handleCapiOutbox(makeRow(), {
        store: s5.store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => nowMs,
      }),
    ).toEqual({ outcome: "done", note: "skipped:currency_rate" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles 500, timeout, and 400 (code 190) without leaking token", async () => {
    const nowMs = Date.parse("2026-12-06T10:06:00.000Z");
    const secretToken = "EAA_SUPER_SECRET_TOKEN_XYZ";

    // 500 -> transient retry, no failed upsert
    const s500 = makeStore(makeBundle({ accessToken: secretToken }));
    const res500 = await handleCapiOutbox(makeRow(), {
      store: s500.store,
      fetchImpl: vi.fn(async () => new Response("err", { status: 500 })) as unknown as typeof fetch,
      now: () => nowMs,
    });
    expect(res500.outcome).toBe("retry");
    expect(s500.upsertCapiEvent).not.toHaveBeenCalled();

    // 400 code 190 -> failed upsert + retry
    const s400 = makeStore(makeBundle({ accessToken: secretToken }));
    const res400 = await handleCapiOutbox(makeRow(), {
      store: s400.store,
      fetchImpl: vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                message: `Invalid token ${secretToken}`,
                code: 190,
                fbtrace_id: "err_trace",
              },
            }),
            { status: 400 },
          ),
      ) as unknown as typeof fetch,
      now: () => nowMs,
    });
    expect(res400).toEqual({
      outcome: "retry",
      error: "Meta CAPI token yaroqsiz (code 190)",
      countAttempt: true,
    });
    expect(s400.upsertCapiEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", fbtraceId: "err_trace" }),
    );

    // Timeout -> transient retry
    const sTimeout = makeStore(makeBundle({ accessToken: secretToken }));
    const timeoutErr = new Error("aborted");
    timeoutErr.name = "TimeoutError";
    const resTimeout = await handleCapiOutbox(makeRow(), {
      store: sTimeout.store,
      fetchImpl: vi.fn().mockRejectedValue(timeoutErr) as unknown as typeof fetch,
      now: () => nowMs,
    });
    expect(resTimeout).toEqual({
      outcome: "retry",
      error: "Meta CAPI timeout (10 s)",
      countAttempt: true,
    });
  });

  it("sends identical USD value (199000 / 12500 = 15.92) in CAPI Lead and browser Pixel", async () => {
    const config = parseMetaCapiConfig({ currency: "USD", usd_rate_uzs: 12500 });
    expect(config).toEqual({ currency: "USD", usd_rate_uzs: 12500 });

    const bundle = makeBundle({ config });
    bundle.order.subtotalTiyin = fromSoum(199_000).toString();
    const { store } = makeStore(bundle);

    let sentBody: Record<string, unknown> = {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
    });

    const res = await handleCapiOutbox(
      makeRow({
        payload: {
          order_id: "11111111-1111-4111-8111-111111111111",
          event_name: "Lead",
        },
      }),
      {
        store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => Date.parse("2026-12-06T10:06:00.000Z"),
        testEventCode: "",
      },
    );
    expect(res).toEqual({ outcome: "done" });

    const customData = (sentBody.data as Array<Record<string, unknown>>)[0]
      ?.custom_data as Record<string, unknown>;
    const browserParams = buildPixelMonetaryParams(fromSoum(199_000), {
      currency: "USD",
      usdRateUzs: 12500,
    });
    expect(customData.currency).toBe("USD");
    expect(customData.value).toBe(15.92);
    expect(browserParams).toEqual({
      currency: customData.currency,
      value: customData.value,
    });
  });

  it("skips CAPI with skipped:currency_rate when currency=USD has invalid/missing rate (no UZS fallback)", async () => {
    for (const badConfig of [
      { currency: "USD" },
      { currency: "USD", usd_rate_uzs: 0 },
      { currency: "USD", usd_rate_uzs: -100 },
      { currency: "USD", usd_rate_uzs: "abc" },
    ]) {
      expect(parseMetaCapiConfig(badConfig)).toEqual({ currency: "USD" });
      const { store } = makeStore(makeBundle({ config: badConfig }));
      const fetchMock = vi.fn();
      const res = await handleCapiOutbox(makeRow(), {
        store,
        fetchImpl: fetchMock as unknown as typeof fetch,
        now: () => Date.parse("2026-12-06T10:06:00.000Z"),
      });
      expect(res).toEqual({ outcome: "done", note: "skipped:currency_rate" });
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });
});
