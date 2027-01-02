import { beforeEach, describe, expect, it, vi } from "vitest";

const funnelMaybeSingleMock = vi.fn();
const rpcMock = vi.fn();
const openOrdersMock = vi.fn();
const guardInsertMock = vi.fn();
const verifyTurnstileMock = vi.fn();

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from: (table: string) => {
      if (table === "funnels") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: funnelMaybeSingleMock,
              eq: () => ({
                maybeSingle: funnelMaybeSingleMock,
              }),
            }),
          }),
        };
      }
      if (table === "orders") {
        const filters: unknown[][] = [];
        const query = {
          select: () => query,
          eq: (...args: unknown[]) => (filters.push(args), query),
          neq: (...args: unknown[]) => (filters.push(args), query),
          gte: (...args: unknown[]) => (filters.push(args), query),
          limit: () => openOrdersMock(filters),
        };
        return query;
      }
      if (table === "webhook_logs") return { insert: guardInsertMock };
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: rpcMock,
  }),
}));

vi.mock("@/lib/turnstile", () => ({
  verifyTurnstileToken: (...args: unknown[]) => verifyTurnstileMock(...args),
}));

import { POST } from "@/app/api/v1/orders/route";
import { AppError } from "@/lib/errors";

const FUNNEL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OFFER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ORDER_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function makeOrderRequest(
  payload: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return new Request("http://localhost:3000/api/v1/orders", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.55, 10.0.0.1",
      "user-agent": "SelleraTest/1.0",
      ...headers,
    },
    body: JSON.stringify(payload),
  });
}

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    funnelId: FUNNEL_ID,
    idempotencyKey: "idem-12345678-abcd",
    offerId: OFFER_ID,
    name: "Alisher Karimov",
    phone: "+998 (90) 123-45-67",
    utm: { source: "fb", medium: "paid", campaign: "Watch_Dec" },
    fb: { adId: "ad_42", fbclid: "IwAR_abc", fbc: "fb.1.1000.IwAR_abc" },
    landingUrl: "https://sellera.uz/shop/watch?utm_source=fb",
    ...overrides,
  };
}

describe("POST /api/v1/orders (createLeadOrder)", () => {
  beforeEach(() => {
    funnelMaybeSingleMock.mockReset();
    rpcMock.mockReset();
    openOrdersMock.mockReset();
    openOrdersMock.mockResolvedValue({ data: [], error: null });
    verifyTurnstileMock.mockReset();
    guardInsertMock.mockReset();
    guardInsertMock.mockResolvedValue({ error: null });

    verifyTurnstileMock.mockResolvedValue({ ok: true, skipped: true });
    funnelMaybeSingleMock.mockResolvedValue({
      data: { id: FUNNEL_ID, workspace_id: WORKSPACE_ID },
      error: null,
    });
    rpcMock.mockImplementation(async (fn: string) => {
      if (fn === "rate_limit_hit") {
        return { data: true, error: null };
      }
      if (fn === "create_lead_order") {
        return {
          data: [
            {
              order_id: ORDER_ID,
              public_token: "tok_32bytes_base64url",
              number: 1001,
              is_new: true,
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC ${fn}`);
    });
  });

  it("creates lead order, ignores client price fields, and returns { orderToken, orderNumber, eventId }", async () => {
    const res = await POST(
      makeOrderRequest(validPayload({ priceTiyin: 1, totalTiyin: 1 })),
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      data: {
        orderToken: "tok_32bytes_base64url",
        orderNumber: 1001,
        eventId: `${ORDER_ID}:Lead`,
      },
    });

    expect(rpcMock).toHaveBeenNthCalledWith(1, "rate_limit_hit", {
      p_key: "ord:ip:203.0.113.55",
      p_window_sec: 60,
      p_max: 30,
    });
    expect(rpcMock).toHaveBeenNthCalledWith(2, "rate_limit_hit", {
      p_key: "ord:ph:998901234567",
      p_window_sec: 3600,
      p_max: 3,
    });

    const createCall = rpcMock.mock.calls.find(
      (call) => call[0] === "create_lead_order",
    );
    expect(createCall).toBeTruthy();
    const params = createCall![1] as Record<string, unknown>;
    expect(params.p_workspace_id).toBe(WORKSPACE_ID);
    expect(params.p_funnel_id).toBe(FUNNEL_ID);
    expect(params.p_offer_id).toBe(OFFER_ID);
    expect(params.p_customer_phone).toBe("998901234567");
    expect(params.p_client_ip).toBe("203.0.113.55");
    expect(typeof params.p_public_token).toBe("string");
    expect((params.p_public_token as string).length).toBeGreaterThanOrEqual(40);
    // Narx va product_id brauzerdan olinmaydi
    expect(params).not.toHaveProperty("p_subtotal_tiyin");
    expect(params).not.toHaveProperty("p_total_tiyin");
    expect(params).not.toHaveProperty("p_product_id");
  });

  it("rejects invalid Zod payload with 400 VALIDATION", async () => {
    const res = await POST(
      makeOrderRequest(validPayload({ name: "A", offerId: "bad-uuid" })),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("VALIDATION");
  });

  it("rejects invalid Uzbekistan mobile prefix with 400 INVALID_PHONE", async () => {
    const res = await POST(
      makeOrderRequest(validPayload({ phone: "+998 12 345 67 89" })),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("INVALID_PHONE");
  });

  it("returns 404 FUNNEL_INACTIVE when funnel is inactive or missing", async () => {
    funnelMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const res = await POST(makeOrderRequest(validPayload()));

    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error.code).toBe("FUNNEL_INACTIVE");
  });

  it("returns 403 SUBSCRIPTION_INACTIVE and logs it when the shop access has ended", async () => {
    rpcMock.mockImplementation(async (fn: string) =>
      fn === "create_lead_order"
        ? { data: null, error: { message: "SUBSCRIPTION_INACTIVE" } }
        : { data: true, error: null },
    );
    const res = await POST(makeOrderRequest(validPayload()));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toEqual({
      code: "SUBSCRIPTION_INACTIVE",
      message: "Bu mahsulot sotuvi vaqtincha to'xtatilgan",
    });
    expect(guardInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ error: "rejected:subscription_inactive" }),
    );
  });

  it("returns 422 INVALID_OFFER when offer does not belong to funnel", async () => {
    rpcMock.mockImplementation(async (fn: string) => {
      if (fn === "rate_limit_hit") return { data: true, error: null };
      return { data: null, error: { message: "OFFER_NOT_FOUND" } };
    });

    const res = await POST(makeOrderRequest(validPayload()));

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("INVALID_OFFER");
  });

  it("returns 429 RATE_LIMITED when IP or phone limit is exceeded", async () => {
    rpcMock.mockImplementation(async (fn: string, args: { p_key: string }) => {
      if (fn === "rate_limit_hit" && args.p_key.startsWith("ord:ip:")) {
        return { data: false, error: null };
      }
      return { data: true, error: null };
    });

    const ipBlocked = await POST(makeOrderRequest(validPayload()));
    expect(ipBlocked.status).toBe(429);
    expect(ipBlocked.headers.get("retry-after")).toBe("60");
    expect((await ipBlocked.json()).error.code).toBe("RATE_LIMITED");

    rpcMock.mockImplementation(async (fn: string, args: { p_key: string }) => {
      if (fn === "rate_limit_hit" && args.p_key.startsWith("ord:ph:")) {
        return { data: false, error: null };
      }
      return { data: true, error: null };
    });

    const phoneBlocked = await POST(makeOrderRequest(validPayload()));
    expect(phoneBlocked.status).toBe(429);
    expect(phoneBlocked.headers.get("retry-after")).toBe("3600");
    expect((await phoneBlocked.json()).error.code).toBe("RATE_LIMITED");
  });

  it("telefon chegarasi: tugallanmagan buyurtmasi bor xaridor o'tadi, faqat o'z do'konida va cheklangan marta", async () => {
    let returnAllowed = true;
    let orderStillOpen = true;
    rpcMock.mockImplementation(async (fn: string, args: { p_key?: string }) => {
      if (fn === "create_lead_order") throw new Error("limitdan oshganda yangi lid ochuvchi RPC chaqirilmaydi");
      if (fn === "return_lead_order") {
        if (!orderStillOpen) return { data: null, error: { message: "PHONE_LIMIT" } };
        return {
          data: [{ order_id: ORDER_ID, public_token: "tok", number: 1001, is_new: false }],
          error: null,
        };
      }
      if (args.p_key === "ord:ph:998901234567") return { data: false, error: null };
      if (args.p_key === "ord:ph:998901234567:return") return { data: returnAllowed, error: null };
      return { data: true, error: null };
    });
    openOrdersMock.mockResolvedValue({ data: [{ id: ORDER_ID }], error: null });

    expect((await POST(makeOrderRequest(validPayload()))).status).toBe(201);
    expect(openOrdersMock.mock.calls[0]![0]).toEqual(
      expect.arrayContaining([
        ["workspace_id", WORKSPACE_ID],
        ["funnel_id", FUNNEL_ID],
        ["customer_phone", "998901234567"],
        ["stage", "placed"],
      ]),
    );

    // Tekshiruvdan keyin buyurtma yopilgan: baza rad etadi, xaridorga oddiy limit xabari
    orderStillOpen = false;
    const closed = await POST(makeOrderRequest(validPayload()));
    expect(closed.status).toBe(429);
    expect((await closed.json()).error.code).toBe("RATE_LIMITED");
    expect(guardInsertMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ error: "rejected:phone_limit" }),
    );
    orderStillOpen = true;

    returnAllowed = false;
    expect((await POST(makeOrderRequest(validPayload()))).status).toBe(429);
  });

  it("skips IP rate limit and sets p_client_ip to null when IP headers are invalid for inet", async () => {
    const res = await POST(
      makeOrderRequest(validPayload(), {
        "x-forwarded-for": "not-an-ip",
        "x-real-ip": "also-bad",
      }),
    );

    expect(res.status).toBe(201);
    const createCall = rpcMock.mock.calls.find(
      (call) => call[0] === "create_lead_order",
    );
    expect((createCall![1] as Record<string, unknown>).p_client_ip).toBeNull();

    const rateLimitCalls = rpcMock.mock.calls.filter(
      (call) => call[0] === "rate_limit_hit",
    );
    expect(rateLimitCalls).toHaveLength(1);
    expect(rateLimitCalls[0]![1]).toEqual({
      p_key: "ord:ph:998901234567",
      p_window_sec: 3600,
      p_max: 3,
    });
  });

  describe("Turnstile ishlamaganda lid yo'qolmaydi", () => {
    const limitKeys = () =>
      rpcMock.mock.calls
        .filter((c) => c[0] === "rate_limit_hit")
        .map((c) => (c[1] as { p_key: string }).p_key);

    function blockKey(prefix: string) {
      const base = rpcMock.getMockImplementation()!;
      rpcMock.mockImplementation(async (fn: string, args: { p_key: string }) =>
        fn === "rate_limit_hit" && args.p_key.startsWith(prefix)
          ? { data: false, error: null }
          : base(fn, args),
      );
    }

    beforeEach(() => {
      verifyTurnstileMock.mockRejectedValue(
        new AppError("TURNSTILE_FAILED", "x"),
      );
    });

    it("accepts a lead without token under stricter limits and logs it without personal data", async () => {
      const res = await POST(makeOrderRequest(validPayload()));
      expect(res.status).toBe(201);
      expect(limitKeys()).toEqual([
        "ord:unv:ip:203.0.113.55",
        "ord:ph:998901234567",
        `ord:unv:fn:${FUNNEL_ID}`,
        "leadguard:log",
      ]);
      expect(guardInsertMock).toHaveBeenCalledExactlyOnceWith({
        provider: "lead_guard",
        workspace_id: WORKSPACE_ID,
        body: { funnel_id: FUNNEL_ID, order_id: ORDER_ID },
        error: "accepted:no_token",
      });
      const logged = JSON.stringify(guardInsertMock.mock.calls);
      expect(logged).not.toContain("901234567");
      expect(logged).not.toContain("Alisher");
      expect(logged).not.toContain("203.0.113.55");
    });

    it("logs verify_failed when a token was sent but not confirmed", async () => {
      const res = await POST(
        makeOrderRequest(validPayload({ turnstileToken: "bad" })),
      );
      expect(res.status).toBe(201);
      expect(guardInsertMock.mock.calls[0]![0].error).toBe(
        "accepted:verify_failed",
      );
    });

    it("rejects with 403 once the per-funnel unverified cap is hit", async () => {
      blockKey("ord:unv:fn:");
      const res = await POST(makeOrderRequest(validPayload()));
      expect(res.status).toBe(403);
      expect(rpcMock.mock.calls.some((c) => c[0] === "create_lead_order")).toBe(
        false,
      );
      expect(guardInsertMock.mock.calls[0]![0].error).toBe(
        "rejected:unverified_funnel_limit",
      );
    });

    it("rejects with 429 when the unverified IP limit is hit", async () => {
      blockKey("ord:unv:ip:");
      const res = await POST(makeOrderRequest(validPayload()));
      expect(res.status).toBe(429);
      expect(guardInsertMock.mock.calls[0]![0].error).toBe(
        "rejected:unverified_ip_limit",
      );
    });

    it("still creates the lead when the guard log cannot be written", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      guardInsertMock.mockRejectedValue(new Error("db down"));
      const res = await POST(makeOrderRequest(validPayload()));
      expect(res.status).toBe(201);
      spy.mockRestore();
    });

    it("does not write the log when the log limiter is exhausted", async () => {
      blockKey("leadguard:log");
      const res = await POST(makeOrderRequest(validPayload()));
      expect(res.status).toBe(201);
      expect(guardInsertMock).not.toHaveBeenCalled();
    });
  });

  it("does not log anything for a verified lead", async () => {
    const res = await POST(makeOrderRequest(validPayload()));
    expect(res.status).toBe(201);
    expect(guardInsertMock).not.toHaveBeenCalled();
  });

  it("logs a rejected lead when the funnel is inactive", async () => {
    funnelMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    await POST(makeOrderRequest(validPayload()));
    expect(guardInsertMock.mock.calls[0]![0].error).toBe(
      "rejected:funnel_inactive",
    );
  });

  it("reklama belgilari yaroqsiz yoki juda uzun bo'lsa ham lid qabul qilinadi", async () => {
    const id = "a".repeat(400);
    const res = await POST(
      makeOrderRequest(
        validPayload({
          utm: { source: "fb", campaign: "k".repeat(900), content: 42 },
          fb: { fbclid: id, fbc: `fb.1.1700000000000.${id}`, fbp: "z".repeat(5000) },
          landingUrl: `https://sellera.uz/shop/watch?fbclid=${"b".repeat(4000)}`,
          name: "Ali ".repeat(60),
        }),
      ),
    );
    expect(res.status).toBe(201);
    const args = rpcMock.mock.calls.find((c) => c[0] === "create_lead_order")![1];
    expect(args).toMatchObject({
      p_utm_source: "fb",
      p_utm_campaign: "k".repeat(256),
      p_utm_content: null,
      p_fbclid: id,
      p_fbc: `fb.1.1700000000000.${id}`,
      p_fbp: null,
    });
    expect(args.p_landing_url).toHaveLength(2048);
    expect(args.p_customer_name).toHaveLength(120);

    const broken = await POST(makeOrderRequest(validPayload({ utm: "x", fb: null, landingUrl: 1 })));
    expect(broken.status).toBe(201);
  });
});
