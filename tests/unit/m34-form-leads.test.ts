import { beforeEach, describe, expect, it, vi } from "vitest";

const { state, rpc, logs, rate, fast } = vi.hoisted(() => ({
  state: { source: null as Record<string, unknown> | null },
  rpc: vi.fn(),
  logs: [] as unknown[],
  rate: vi.fn(),
  fast: vi.fn(),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    rpc,
    from: (table: string) => {
      if (table === "webhook_logs") {
        return {
          insert: (row: unknown) => {
            logs.push(row);
            return { select: () => ({ single: async () => ({ data: { id: 1 }, error: null }) }) };
          },
          update: (row: unknown) => {
            logs.push(row);
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: state.source, error: null }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/rate-limit", () => ({ hitPostgresRateLimit: rate }));
vi.mock("@/lib/outbox/worker", () => ({
  scheduleAfter: (fn: () => unknown) => fn(),
  runOrderOutboxFastPath: fast,
}));

import { POST } from "@/app/api/webhooks/leads/[integrationId]/[token]/route";
import { hashLeadToken, leadTokenMatches } from "@/lib/leads/form-source";
import { leadLogShape, parseFormLead } from "@/lib/leads/payload";

const ID = "11111111-1111-4111-8111-111111111111";
const WS = "22222222-2222-4222-8222-222222222222";
const FUNNEL = "33333333-3333-4333-8333-333333333333";
const TOKEN = "maxfiy-kalit-123";

const parse = (v: unknown) => parseFormLead(v, JSON.stringify(v));

const send = (body: string, token = TOKEN, type = "application/json", id = ID) =>
  POST(
    new Request(`https://sellera.uz/api/webhooks/leads/${id}/${token}`, {
      method: "POST",
      body,
      headers: { "content-type": type, authorization: "Bearer sirli" },
    }),
    { params: Promise.resolve({ integrationId: id, token }) },
  );

const LEAD = JSON.stringify({ leadgen_id: "77", full_name: "Dilnoza Karimova", phone: "+998901234567" });

describe("parseFormLead", () => {
  it("Facebook Graph API ko'rinishi", () => {
    expect(
      parse({
        id: "900",
        created_time: "2026-12-24T10:00:00+0000",
        ad_id: "5",
        form_id: "6",
        field_data: [
          { name: "full_name", values: ["Dilnoza"] },
          { name: "phone_number", values: ["+998901234567"] },
        ],
      }),
    ).toMatchObject({ externalId: "900:998901234567", name: "Dilnoza", phone: "998901234567", adId: "5" });
  });

  it("tekis, o'zbekcha, ruscha va ichma-ich ko'rinishlar", () => {
    for (const v of [
      { ism: "Ali", telefon: "90 123 45 67" },
      { Ismingiz: "Ali", "Telefon raqamingiz": "+998 (90) 123-45-67" },
      { data: { lead: { name: "Ali", phone: 998901234567 } } },
      { Имя: "Ali", Телефон: "998901234567" },
      { first_name: "Ali", phone_number: "p:+998901234567" },
      [{ fields: [{ key: "name", value: "Ali" }, { key: "phone", value: "901234567" }] }],
    ]) {
      expect(parse(v), JSON.stringify(v)).toMatchObject({ name: "Ali", phone: "998901234567" });
    }
  });

  it("umumiy id takrorlansa ham boshqa odamning lidi yo'qolmaydi", () => {
    const a = parse({ id: "akkaunt", name: "Ali", phone: "901234567" });
    const b = parse({ id: "akkaunt", name: "Vali", phone: "901234568" });
    expect(a?.externalId).not.toBe(b?.externalId);
  });

  it("yaroqsiz raqam null, asl matn saqlanadi; sinov lidi va begona xabar", () => {
    expect(parse({ name: "Ali", phone: "12345" })).toMatchObject({ phone: null, rawPhone: "12345" });
    expect(
      parse({ full_name: "<test lead: dummy data for full_name>", phone_number: "<test lead: dummy data for phone_number>" })?.isTest,
    ).toBe(true);
    expect(parse({ event: "ping" })).toBeNull();
    expect(parse(null)).toBeNull();
  });

  it("juda chuqur yoki katta tanada qotmaydi", () => {
    let v: unknown = { phone: "901234567" };
    for (let i = 0; i < 2000; i++) v = { a: v };
    expect(parseFormLead(v, "x")).toBeNull();
  });
});

describe("POST /api/webhooks/leads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    logs.length = 0;
    rate.mockResolvedValue(true);
    state.source = {
      workspace_id: WS,
      status: "connected",
      config: { funnel_id: FUNNEL, token_hash: hashLeadToken(TOKEN) },
    };
    rpc.mockResolvedValue({
      data: [{ status: "created", error_code: null, order_id: ID, repeated: false }],
      error: null,
    });
  });

  it("lidni do'konning o'z sahifasiga yozadi va xabarni darhol yuboradi", async () => {
    const res = await send(LEAD);
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "ingest_form_lead",
      expect.objectContaining({
        p_workspace_id: WS,
        p_funnel_id: FUNNEL,
        p_external_id: "77",
        p_phone: "998901234567",
      }),
    );
    expect(fast).toHaveBeenCalledWith(ID);
  });

  it("jurnalda ism, telefon, kalit va sarlavha siri yo'q", async () => {
    await send(LEAD);
    const text = JSON.stringify(logs);
    for (const secret of ["Dilnoza", "901234567", TOKEN, "sirli"]) expect(text).not.toContain(secret);
    expect(text).toContain("full_name");
  });

  it("noto'g'ri kalit, uzilgan yoki yo'q manba, UUID emas → 404, baza o'zgarmaydi", async () => {
    expect((await send(LEAD, "boshqa")).status).toBe(404);
    expect((await send(LEAD, TOKEN, "application/json", "abc")).status).toBe(404);
    state.source = { ...state.source, status: "disabled" };
    expect((await send(LEAD)).status).toBe(404);
    state.source = null;
    expect((await send(LEAD)).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("form-urlencoded qabul qilinadi; buzuq, katta va maydonsiz tana rad", async () => {
    expect(
      (await send("name=Ali&phone=%2B998901234567", TOKEN, "application/x-www-form-urlencoded")).status,
    ).toBe(200);
    rpc.mockClear();
    expect((await send("{buzuq")).status).toBe(400);
    expect((await send(JSON.stringify({ a: "x".repeat(40_000) }))).status).toBe(413);
    expect((await send('{"event":"ping"}')).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("baza xatosi 500 va limit 429: yuboruvchi qayta uradi", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { message: "db" } });
    expect((await send(LEAD)).status).toBe(500);
    rate.mockResolvedValue(false);
    expect((await send(LEAD)).status).toBe(429);
    spy.mockRestore();
  });

  it("takror lid xabarni ikkinchi marta yubormaydi", async () => {
    rpc.mockResolvedValue({
      data: [{ status: "created", error_code: null, order_id: ID, repeated: true }],
      error: null,
    });
    expect((await send(LEAD)).status).toBe(200);
    expect(fast).not.toHaveBeenCalled();
  });
});

it("kalit solishtirish va jurnal ko'rinishi", () => {
  expect(leadTokenMatches(TOKEN, hashLeadToken(TOKEN))).toBe(true);
  expect(leadTokenMatches(TOKEN, undefined)).toBe(false);
  expect(leadTokenMatches(TOKEN, "")).toBe(false);
  expect(leadLogShape({ field_data: [{ name: "phone", values: ["+99890"] }], n: 5 })).toEqual({
    field_data: [{ name: "phone", values: ["<6>"] }],
    n: "<son>",
  });
});
