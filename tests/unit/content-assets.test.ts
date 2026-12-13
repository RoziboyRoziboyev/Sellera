import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPublicStorageUrl,
  buildStorageObjectPath,
  collectAndValidateLocalAssets,
  ensureFunnelMediaBucket,
  FUNNEL_MEDIA_BUCKET,
  funnelPackSchema,
  MAX_ASSET_BYTES,
  replaceContentAssetPaths,
  resolveLocalAssetPath,
  type StorageBucketClient,
} from "@/lib/funnel/content-assets";
import {
  buildFunnelWritePlan,
  upsertPilotProduct,
  type PilotProductStore,
} from "@/lib/funnel/seed-helpers";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sellera-m10-"));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, "images"), { recursive: true });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("M10 — content-assets va seed-pilot mahsulot qayta ishlatish", () => {
  it("lokal yo'lni sha256 asosidagi deterministik public URL ga almashtiradi, tashqi URL'larga tegmaydi", () => {
    const dir = makeTempDir();
    const imgBytes = Buffer.from("fake-png-bytes-for-hash-determinism");
    fs.writeFileSync(path.join(dir, "images", "1.png"), imgBytes);

    const pack = funnelPackSchema.parse({
      funnelSlug: "watch",
      content: {
        shopName: "Test",
        headline: "Aqlli soat",
        images: ["images/1.png", "https://cdn.example.com/hero.jpg"],
        videoUrl: "https://cdn.example.com/demo.mp4",
        reviews: [
          { name: "Ali", text: "Zo'r", image: "images/1.png" },
          { name: "Vali", text: "Yaxshi", image: "https://cdn.example.com/r.jpg" },
        ],
        privacyUrl: "/maxfiylik",
      },
    });

    const assets1 = collectAndValidateLocalAssets(dir, pack.content);
    const assets2 = collectAndValidateLocalAssets(dir, pack.content);
    expect(assets1).toHaveLength(1);
    expect(assets1[0]?.sha256Prefix).toHaveLength(12);
    expect(assets1[0]?.sha256Prefix).toBe(assets2[0]?.sha256Prefix);

    const objPath = buildStorageObjectPath(
      "test-shop",
      pack.funnelSlug,
      assets1[0]!.sha256Prefix,
      assets1[0]!.ext,
    );
    const publicUrl = buildPublicStorageUrl(
      "https://proj.supabase.co",
      FUNNEL_MEDIA_BUCKET,
      objPath,
    );

    const result = replaceContentAssetPaths(pack.content, {
      "images/1.png": publicUrl,
    });

    expect(result.images).toEqual([publicUrl, "https://cdn.example.com/hero.jpg"]);
    expect(result.videoUrl).toBe("https://cdn.example.com/demo.mp4");
    expect(result.reviews[0]?.image).toBe(publicUrl);
    expect(result.reviews[1]?.image).toBe("https://cdn.example.com/r.jpg");
    expect(result.privacyUrl).toBe("/maxfiylik");
  });

  it("papkadan tashqariga chiqishni ('../') va absolyut lokal yo'lni rad etadi", () => {
    const dir = makeTempDir();
    expect(() => resolveLocalAssetPath(dir, "../secret.png")).toThrow(/\.\./);
    expect(() => resolveLocalAssetPath(dir, "images/../../secret.png")).toThrow(/\.\./);
    expect(() => resolveLocalAssetPath(dir, "/etc/passwd.png")).toThrow(/nisbiy/);
  });

  it("mavjud bo'lmagan fayl uchun xato beradi", () => {
    const dir = makeTempDir();
    const pack = funnelPackSchema.parse({
      funnelSlug: "watch",
      content: {
        headline: "Aqlli soat",
        images: ["images/yoq.png"],
      },
    });

    expect(() => collectAndValidateLocalAssets(dir, pack.content)).toThrow(
      /Fayl topilmadi/,
    );
  });

  it("ruxsat etilmagan kengaytma va 3 MB dan katta fayl uchun xato beradi", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "images", "doc.pdf"), Buffer.from("pdf"));
    fs.writeFileSync(path.join(dir, "images", "anim.gif"), Buffer.from("gif"));
    expect(() => resolveLocalAssetPath(dir, "images/doc.pdf")).toThrow(
      /kengaytmasi/,
    );
    expect(() => resolveLocalAssetPath(dir, "images/anim.gif")).toThrow(
      /kengaytmasi/,
    );

    const bigPath = path.join(dir, "images", "big.jpg");
    fs.writeFileSync(bigPath, Buffer.alloc(MAX_ASSET_BYTES + 1, 1));
    const pack = funnelPackSchema.parse({
      funnelSlug: "watch",
      content: {
        headline: "Aqlli soat",
        images: ["images/big.jpg"],
      },
    });
    expect(() => collectAndValidateLocalAssets(dir, pack.content)).toThrow(
      /3 MB dan katta/,
    );
  });

  it("ensureFunnelMediaBucket: public: false bo'lsa to'xtaydi, yo'q bo'lsa public yaratadi", async () => {
    const privateStorage: StorageBucketClient = {
      getBucket: vi.fn(async () => ({ data: { public: false }, error: null })),
      createBucket: vi.fn(async () => ({ error: null })),
    };

    await expect(ensureFunnelMediaBucket(privateStorage)).rejects.toThrow(
      /public emas/,
    );
    expect(privateStorage.createBucket).not.toHaveBeenCalled();

    const missingStorage: StorageBucketClient = {
      getBucket: vi.fn(async () => ({
        data: null,
        error: { message: "Bucket not found" },
      })),
      createBucket: vi.fn(async () => ({ error: null })),
    };

    await ensureFunnelMediaBucket(missingStorage);
    expect(missingStorage.createBucket).toHaveBeenCalledWith(FUNNEL_MEDIA_BUCKET, {
      public: true,
      fileSizeLimit: MAX_ASSET_BYTES,
      allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    });
  });

  it("pilots/namuna papkasi to'liq tekshiruvdan o'tadi", () => {
    const namunaDir = path.resolve(process.cwd(), "pilots", "namuna");
    const raw = JSON.parse(
      fs.readFileSync(path.join(namunaDir, "funnel.json"), "utf8"),
    );
    const pack = funnelPackSchema.parse(raw);
    expect(pack.funnelSlug).toBe("namuna");
    expect(pack.content.countdown.endsAt).toBe("2027-06-30T23:59:00+05:00");

    const assets = collectAndValidateLocalAssets(namunaDir, pack.content);
    expect(assets).toHaveLength(3);
    const urlMap = Object.fromEntries(
      assets.map((a) => [
        a.localRef,
        buildPublicStorageUrl(
          "https://demo.supabase.co",
          FUNNEL_MEDIA_BUCKET,
          buildStorageObjectPath("namuna", pack.funnelSlug, a.sha256Prefix, a.ext),
        ),
      ]),
    );
    const parsed = replaceContentAssetPaths(pack.content, urlMap);
    expect(parsed.images).toHaveLength(3);
    expect(parsed.benefits.length).toBeGreaterThanOrEqual(3);
    expect(parsed.reviews).toHaveLength(3);
    expect(parsed.faq).toHaveLength(4);
  });

  it("upsertPilotProduct: voronka mavjud bo'lsa product_id ni qayta ishlatadi, yangisini yaratmaydi", async () => {
    const updateProduct = vi.fn(async (id: string) => ({ id }));
    const insertProduct = vi.fn(async () => ({ id: "prod-new" }));
    const store: PilotProductStore = { updateProduct, insertProduct };

    const reused = await upsertPilotProduct(store, {
      workspaceId: "ws-1",
      existingProductId: "prod-existing",
      name: "Yangilangan nom",
      mxikCode: "12345",
    });

    expect(reused).toEqual({ id: "prod-existing", reused: true });
    expect(updateProduct).toHaveBeenCalledWith("prod-existing", "ws-1", {
      name: "Yangilangan nom",
      mxik_code: "12345",
    });
    expect(insertProduct).not.toHaveBeenCalled();
  });

  it("upsertPilotProduct: yangi voronkada yangi products qatori yaratadi", async () => {
    const updateProduct = vi.fn(async (id: string) => ({ id }));
    const insertProduct = vi.fn(async () => ({ id: "prod-new" }));
    const store: PilotProductStore = { updateProduct, insertProduct };

    const created = await upsertPilotProduct(store, {
      workspaceId: "ws-1",
      existingProductId: null,
      name: "Yangi mahsulot",
      mxikCode: null,
    });
    expect(created).toEqual({ id: "prod-new", reused: false });
    expect(insertProduct).toHaveBeenCalledWith({
      workspace_id: "ws-1",
      name: "Yangi mahsulot",
      mxik_code: null,
    });
    expect(updateProduct).not.toHaveBeenCalled();
  });

  it("buildFunnelWritePlan: yangi voronkada content yozadi, mavjudida saqlab qoladi, boshqa workspace'da to'xtaydi", () => {
    const baseInput = {
      workspaceId: "ws-1",
      productId: "prod-1",
      slug: "namuna",
      status: "active",
      priceTiyin: "19900000",
      oldPriceTiyin: "35000000",
      deliveryFeeTiyin: "0",
      paymentSettings: { methods: ["cod"] },
      defaultContent: { headline: "Default" },
    };

    const insertPlan = buildFunnelWritePlan({
      ...baseInput,
      existingFunnel: null,
    });
    expect(insertPlan.mode).toBe("insert");
    if (insertPlan.mode === "insert") {
      expect(insertPlan.payload.content).toEqual({ headline: "Default" });
    }

    const updatePlan = buildFunnelWritePlan({
      ...baseInput,
      existingFunnel: {
        id: "fun-1",
        workspace_id: "ws-1",
        product_id: "prod-1",
      },
    });
    expect(updatePlan.mode).toBe("update");
    expect("content" in updatePlan.payload).toBe(false);
    expect(updatePlan.payload).toEqual({
      workspace_id: "ws-1",
      product_id: "prod-1",
      slug: "namuna",
      status: "active",
      price_tiyin: "19900000",
      old_price_tiyin: "35000000",
      delivery_fee_tiyin: "0",
      payment_settings: { methods: ["cod"] },
      updated_at: expect.any(String),
    });

    expect(() =>
      buildFunnelWritePlan({
        ...baseInput,
        existingFunnel: {
          id: "fun-2",
          workspace_id: "ws-other",
          product_id: "prod-2",
        },
      }),
    ).toThrow("Bu slug boshqa do'konga tegishli: namuna");
  });
});
