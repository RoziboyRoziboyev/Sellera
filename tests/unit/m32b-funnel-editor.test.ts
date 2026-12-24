import { beforeEach, describe, expect, it, vi } from "vitest";

const updateFunnelSettings = vi.fn();
const updateFunnelContent = vi.fn();
const changeFunnelStatus = vi.fn();
const createFunnelWithProduct = vi.fn();
const getFunnelForEdit = vi.fn();

vi.mock("@/lib/funnel/mutations", () => ({
  updateFunnelSettings: (...a: unknown[]) => updateFunnelSettings(...a),
  updateFunnelContent: (...a: unknown[]) => updateFunnelContent(...a),
  changeFunnelStatus: (...a: unknown[]) => changeFunnelStatus(...a),
  createFunnelWithProduct: (...a: unknown[]) => createFunnelWithProduct(...a),
}));
vi.mock("@/lib/funnel/edit-queries", () => ({
  getFunnelForEdit: (...a: unknown[]) => getFunnelForEdit(...a),
}));

import type { FunnelEditData } from "@/lib/funnel/edit-queries";
import { funnelContentSchema } from "@/lib/funnel/schema";
import {
  createSellerFunnel,
  getSellerStartSteps,
  saveSellerFunnel,
  setSellerFunnelActive,
  type SellerFunnelForm,
} from "@/lib/seller/funnel-editor";
import { handleSellerUpload } from "@/lib/seller/upload";

const WS = "11111111-1111-4111-8111-111111111111";
const FUNNEL = "22222222-2222-4222-8222-222222222222";
const OTHER_FUNNEL = "33333333-3333-4333-8333-333333333333";
const MEDIA = "https://db.example.co/storage/v1/object/public/funnel-media";
const actor = { email: "s@example.com", workspaceId: WS, workspaceSlug: "shop" };
const sellerInfo = {
  legalName: "YaTT Ali",
  phone: "998901234567",
  address: "Toshkent",
  email: "s@example.com",
  returnPolicy: "10 kun",
};

function funnel(overrides: Partial<FunnelEditData> = {}): FunnelEditData {
  return {
    id: FUNNEL,
    workspaceId: WS,
    sellerName: "Shop",
    sellerSlug: "shop",
    slug: "soat",
    status: "draft",
    updatedAt: "t0",
    productId: "p",
    productName: "Soat",
    mxikCode: "",
    priceSoum: 100,
    oldPriceSoum: null,
    deliveryFeeSoum: 0,
    abandonAfterSec: 240,
    atmosConnected: false,
    telegramConnected: true,
    codEnabled: true,
    atmosEnabled: false,
    prepayEnabled: true,
    prepayAmountSoum: 50_000,
    onlineIncentivePercent: 10,
    offers: [],
    content: funnelContentSchema.parse({
      shopName: "Shop",
      headline: "Soat",
      images: ["/eski.jpg"],
      privacyUrl: "/maxfiylik",
      reviews: [{ name: "Ali", text: "Zo'r", verified: true, rating: 5 }],
      seller: sellerInfo,
    }),
    countdownEndsAtLocal: "",
    activationReadiness: { ok: true, errors: [], warnings: [] },
    ...overrides,
  };
}

function form(overrides: Record<string, unknown> = {}): SellerFunnelForm {
  return {
    funnelId: FUNNEL,
    expectedUpdatedAt: "t0",
    productName: "Soat",
    mxikCode: "",
    slug: "soat",
    deliveryFeeSoum: 30_000,
    oldPriceSoum: null,
    offers: [
      { title: "2 dona", quantity: 2, priceSoum: 350_000, badge: "", isDefault: true },
      { title: "1 dona", quantity: 1, priceSoum: 199_000, badge: "", isDefault: false },
    ],
    payment: {
      cod: false,
      atmos: true,
      prepay: false,
      prepayAmountSoum: 0,
      onlineIncentivePercent: 0,
    },
    headline: "Soat",
    subheadline: "",
    ctaText: "Buyurtma berish",
    deliveryInfo: "",
    images: ["/eski.jpg", `${MEDIA}/shop/soat/ab12cd34ef56.jpg`],
    videoUrl: "",
    countdownEnabled: false,
    countdownEndsAtLocal: "",
    stockBadgeEnabled: false,
    benefits: [],
    reviews: [],
    faq: [],
    seller: sellerInfo,
    ...overrides,
  };
}

/** Faqat `slug` qidiruvi va outbox yozuvi; filtrlar tekshiriladi. */
function makeDb() {
  const outbox: Record<string, unknown>[] = [];
  const filters: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (col: string, value: unknown) => {
      filters.push([col, value]);
      return query;
    },
    maybeSingle: async () => {
      const f = Object.fromEntries(filters.splice(0));
      return {
        data: f.id === FUNNEL && f.workspace_id === WS ? { slug: "soat" } : null,
        error: null,
      };
    },
  };
  const db = {
    from: (table: string) =>
      table === "outbox"
        ? {
            upsert: async (row: Record<string, unknown>) => {
              outbox.push(row);
              return { error: null };
            },
          }
        : query,
  };
  return { db: db as never, outbox };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.co");
  getFunnelForEdit.mockResolvedValue(funnel());
  updateFunnelSettings.mockResolvedValue({
    ok: true,
    funnelId: FUNNEL,
    oldSlug: "soat",
    newSlug: "soat",
    updatedAt: "t1",
  });
  updateFunnelContent.mockResolvedValue({
    ok: true,
    funnelId: FUNNEL,
    slug: "soat",
    updatedAt: "t2",
  });
  changeFunnelStatus.mockResolvedValue({
    ok: true,
    funnelId: FUNNEL,
    slug: "soat",
    status: "active",
    updatedAt: "t3",
    warnings: [],
  });
});

const savedSettings = () => updateFunnelSettings.mock.calls[0][2].input;
const savedContent = () => updateFunnelContent.mock.calls[0][2].rawContent;

describe("sotuvchi sahifasini saqlash", () => {
  it("do'kon faqat sessiyadan, formadagi workspaceId e'tiborsiz; ikki yozuv bitta zanjirda", async () => {
    const res = await saveSellerFunnel(makeDb().db, actor, form({ workspaceId: "begona" }));
    expect(res).toMatchObject({ ok: true, updatedAt: "t2", needs: [] });
    expect(getFunnelForEdit).toHaveBeenCalledWith(
      "soat",
      expect.objectContaining({ workspaceId: WS }),
    );
    expect(updateFunnelSettings.mock.calls[0][2]).toMatchObject({
      workspaceId: WS,
      expectedUpdatedAt: "t0",
    });
    expect(updateFunnelContent.mock.calls[0][2]).toMatchObject({
      workspaceId: WS,
      expectedUpdatedAt: "t1",
    });
  });

  it("begona sahifa topilmaydi va hech narsa yozilmaydi", async () => {
    const { db } = makeDb();
    expect(await saveSellerFunnel(db, actor, form({ funnelId: OTHER_FUNNEL }))).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(
      await setSellerFunnelActive(db, actor, {
        funnelId: OTHER_FUNNEL,
        expectedUpdatedAt: "t0",
        active: true,
      }),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
    for (const fn of [updateFunnelSettings, updateFunnelContent, changeFunnelStatus]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("tepadagi narx eng kichik paketdan; ko'rinmaydigan sozlamalar saqlanadi", async () => {
    await saveSellerFunnel(makeDb().db, actor, form());
    expect(savedSettings()).toMatchObject({
      priceSoum: 199_000,
      abandonAfterSec: 240,
      // Atmos ulanmagan: forma yuborgan qiymatlar o'tmaydi
      codEnabled: true,
      atmosEnabled: false,
      prepayEnabled: true,
      prepayAmountSoum: 50_000,
      onlineIncentivePercent: 10,
    });
  });

  it("'tasdiqlangan' belgisini sotuvchi qo'ya olmaydi, asoschi qo'ygani matn o'zgarsa o'chadi", async () => {
    await saveSellerFunnel(
      makeDb().db,
      actor,
      form({
        reviews: [
          { name: "Soxta", text: "Men oldim", rating: 5, verified: true },
          { name: "Ali", text: "Zo'r", rating: 5 },
          { name: "Ali", text: "Zo'r, tavsiya qilaman", rating: 5, verified: true },
        ],
      }),
    );
    expect(savedContent().reviews.map((r: { verified: boolean }) => r.verified)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it.each([
    "https://evil.example/x.jpg",
    `${MEDIA}/boshqa-dokon/soat/ab12.jpg`,
    `${MEDIA}/shop/../boshqa/ab12.jpg`,
    "javascript:alert(1)",
  ])("begona rasm rad etiladi: %s", async (url) => {
    const res = await saveSellerFunnel(makeDb().db, actor, form({ images: [url] }));
    expect(res).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(updateFunnelSettings).not.toHaveBeenCalled();
  });

  it("mazmunda xato bo'lsa narx ham saqlanmaydi", async () => {
    const res = await saveSellerFunnel(
      makeDb().db,
      actor,
      form({ benefits: [{ title: "Sifat", text: "" }] }),
    );
    expect(res.ok).toBe(false);
    expect(updateFunnelSettings).not.toHaveBeenCalled();
  });

  it("boshqa oynada o'zgargan bo'lsa to'xtaydi", async () => {
    updateFunnelSettings.mockResolvedValue({ ok: false, code: "CONFLICT", error: "yangilang" });
    expect(await saveSellerFunnel(makeDb().db, actor, form())).toMatchObject({ code: "CONFLICT" });
    expect(updateFunnelContent).not.toHaveBeenCalled();
  });

  it("yoqilgan sahifaning manzili o'zgarmaydi", async () => {
    getFunnelForEdit.mockResolvedValue(funnel({ status: "active" }));
    await saveSellerFunnel(makeDb().db, actor, form({ slug: "yangi-manzil" }));
    expect(savedSettings().slug).toBe("soat");
  });
});

describe("yoqish", () => {
  const activate = (db: never) =>
    setSellerFunnelActive(db, actor, {
      funnelId: FUNNEL,
      expectedUpdatedAt: "t0",
      active: true,
    });

  it("rekvizitsiz yoki rasmsiz yoqilmaydi; Telegram talab qilinmaydi (M33)", async () => {
    getFunnelForEdit.mockResolvedValue(
      funnel({
        telegramConnected: false,
        content: funnelContentSchema.parse({ headline: "Soat" }),
      }),
    );
    const res = await activate(makeDb().db);
    expect(res).toMatchObject({ ok: false, code: "VALIDATION" });
    if (!res.ok) {
      expect(res.error).toContain("rasm");
      expect(res.error).toContain("Sotuvchi ma'lumotlarini");
      expect(res.error).not.toContain("Telegram");
    }
    expect(changeFunnelStatus).not.toHaveBeenCalled();
  });

  it("yoqilganda asoschiga bitta xabar, telefon va emailsiz", async () => {
    const { db, outbox } = makeDb();
    expect(await activate(db)).toMatchObject({ ok: true, status: "active" });
    expect(outbox).toEqual([
      {
        workspace_id: WS,
        topic: "telegram.send",
        payload: {
          kind: "ops_alert",
          alert: "seller_page_live",
          shop_slug: "shop",
          funnel_slug: "soat",
        },
        dedupe_key: `ops:page:${FUNNEL}`,
      },
    ]);
  });

  it("muddat tugagan yoki tarif to'lgan bo'lsa bazadagi rad javobi qaytadi", async () => {
    changeFunnelStatus.mockResolvedValue({
      ok: false,
      code: "SUBSCRIPTION_INACTIVE",
      error: "Do'kon muddati tugagan",
    });
    const { db, outbox } = makeDb();
    expect(await activate(db)).toMatchObject({ ok: false, code: "SUBSCRIPTION_INACTIVE" });
    expect(outbox).toHaveLength(0);
  });
});

function dbWith(rows: Record<string, unknown>) {
  const from = (table: string) => {
    const result = { data: rows[table] ?? null, error: null };
    const chain = {
      select: () => chain,
      eq: () => chain,
      neq: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => result,
      then: (resolve: (v: typeof result) => unknown) => resolve(result),
    };
    return chain;
  };
  return { from } as unknown as Parameters<typeof createSellerFunnel>[0];
}

describe("yangi sahifa", () => {
  it("manzil nomdan yasaladi, band bo'lsa son qo'shiladi", async () => {
    createFunnelWithProduct
      .mockResolvedValueOnce({ ok: false, code: "CONFLICT", error: "band" })
      .mockResolvedValueOnce({ ok: true, funnelId: FUNNEL, slug: "aqlli-soat-123", productId: "p" });
    const res = await createSellerFunnel(dbWith({}), actor, {
      productName: "Ақлли соат",
      priceSoum: 199_000,
      deliveryFeeSoum: 0,
    });
    expect(res).toEqual({ ok: true, slug: "aqlli-soat-123" });
    const slugs = createFunnelWithProduct.mock.calls.map((c) => c[2].input.slug);
    expect(slugs[0]).toBe("aqlli-soat");
    expect(slugs[1]).toMatch(/^aqlli-soat-\d{3}$/);
    expect(createFunnelWithProduct.mock.calls[0][2].workspaceId).toBe(WS);
  });
});

describe("yangi sotuvchiga yordam", () => {
  const input = { productName: "Soat", priceSoum: 199_000, deliveryFeeSoum: 0 };

  it("rekvizitlar oldingi sahifadan, birinchi sahifada telefon va email", async () => {
    createFunnelWithProduct.mockResolvedValue({ ok: true, funnelId: FUNNEL, slug: "soat", productId: "p" });
    await createSellerFunnel(
      dbWith({ funnels: [{ content: {} }, { content: { seller: sellerInfo } }] }),
      actor,
      input,
    );
    expect(createFunnelWithProduct.mock.lastCall![2].sellerInfo).toEqual(sellerInfo);

    await createSellerFunnel(
      dbWith({ funnels: [], workspaces: { owner_phone: "998901112233" } }),
      actor,
      input,
    );
    expect(createFunnelWithProduct.mock.lastCall![2].sellerInfo).toEqual({
      legalName: "",
      phone: "998901112233",
      address: "",
      email: "s@example.com",
      returnPolicy: "",
    });
  });

  it("boshlash ro'yxati sahifa yoqilib, birinchi buyurtma tushguncha turadi", async () => {
    const page = { slug: "soat", status: "active", content: { seller: sellerInfo } };
    await expect(
      getSellerStartSteps(dbWith({ funnels: [page], orders: [] }), WS, false),
    ).resolves.toMatchObject({ activate: true, order: false, activeSlug: "soat" });
    await expect(
      getSellerStartSteps(dbWith({ funnels: [page], orders: [{ id: "o" }] }), WS, false),
    ).resolves.toBeNull();
    await expect(
      getSellerStartSteps(dbWith({ funnels: [{ ...page, status: "draft" }], orders: [] }), WS, false),
    ).resolves.toMatchObject({ activate: false, activeSlug: null });
  });
});

describe("rasm yuklash", () => {
  const PNG = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082",
    "hex",
  );
  const session = { ...actor, mustChangePassword: false } as never;

  function request(origin = "https://sellera.test") {
    const body = new FormData();
    body.append("workspaceId", "begona-dokon");
    body.append("funnelId", FUNNEL);
    body.append("file", new File([PNG], "a.png", { type: "image/png" }));
    return new Request("https://sellera.test/api/kabinet/upload", {
      method: "POST",
      headers: { origin },
      body,
    });
  }

  function uploadDb(found: boolean) {
    const seen: [string, string, unknown][] = [];
    const db = {
      from: (table: string) => {
        const q = {
          select: () => q,
          eq: (col: string, value: unknown) => {
            seen.push([table, col, value]);
            return q;
          },
          maybeSingle: async () => ({
            data: table === "workspaces" ? { id: WS, slug: "shop" } : found ? { id: FUNNEL, slug: "soat" } : null,
            error: null,
          }),
        };
        return q;
      },
    };
    return { db: db as never, seen };
  }

  it("do'kon sessiyadan olinadi, begona sahifaga 404", async () => {
    const { db, seen } = uploadDb(false);
    const res = await handleSellerUpload(request(), {
      siteUrlEnv: "https://sellera.test",
      db,
      supabaseUrl: "https://db.example.co",
      getSession: async () => session,
      hitRateLimit: async () => true,
    });
    expect(res.status).toBe(404);
    expect(seen).toContainEqual(["funnels", "workspace_id", WS]);
    expect(JSON.stringify(seen)).not.toContain("begona-dokon");
  });

  it("sessiyasiz 401, begona manbadan 403, limitda 429", async () => {
    const base = {
      siteUrlEnv: "https://sellera.test",
      db: uploadDb(true).db,
      getSession: async () => session,
      hitRateLimit: async () => true,
    };
    const status = async (extra: object, origin?: string) =>
      (await handleSellerUpload(request(origin), { ...base, ...extra })).status;
    expect(await status({ getSession: async () => null })).toBe(401);
    expect(await status({}, "https://evil.test")).toBe(403);
    expect(await status({ hitRateLimit: async () => false })).toBe(429);
  });
});
