import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  benefitItemSchema,
  countdownSchema,
  faqItemSchema,
  EMPTY_SELLER_INFO,
  funnelContentSchema,
  sellerInfoSchema,
  stockBadgeSchema,
  type FunnelContent,
} from "./schema";

export const FUNNEL_MEDIA_BUCKET = "funnel-media";
export const MAX_ASSET_BYTES = 3 * 1024 * 1024; // 3 MB

export const ALLOWED_ASSET_MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export function isExternalOrRootUrl(value: string): boolean {
  return (
    value.startsWith("https://") ||
    value.startsWith("http://") ||
    value.startsWith("/")
  );
}

const assetRefSchema = z
  .string()
  .trim()
  .min(1, "Fayl yo'li yoki URL bo'sh bo'lmasin");

export const funnelContentInputSchema = z.object({
  shopName: z.string().trim().min(1).default("Sellera"),
  headline: z.string().trim().min(1),
  subheadline: z.string().trim().optional().default(""),
  images: z.array(assetRefSchema).default([]),
  videoUrl: assetRefSchema.nullable().optional().default(null),
  countdown: countdownSchema.default({ enabled: false, endsAt: null }),
  stockBadge: stockBadgeSchema.default({ enabled: false }),
  benefits: z.array(benefitItemSchema).default([]),
  reviews: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        text: z.string().trim().min(1),
        image: assetRefSchema.nullable().optional().default(null),
        verified: z.boolean().optional().default(false),
        rating: z.number().int().min(1).max(5).nullable().optional().default(null),
      }),
    )
    .default([]),
  faq: z.array(faqItemSchema).default([]),
  ctaText: z.string().trim().min(1).default("Buyurtma berish"),
  deliveryInfo: z.string().trim().optional().default(""),
  privacyUrl: assetRefSchema.optional().default("/maxfiylik"),
  seller: sellerInfoSchema.default(EMPTY_SELLER_INFO),
});

export type FunnelContentInput = z.infer<typeof funnelContentInputSchema>;

export const funnelPackSchema = z.object({
  funnelSlug: z
    .string()
    .trim()
    .min(1, "funnelSlug bo'sh bo'lmasin")
    .regex(/^[a-z0-9-]+$/, "funnelSlug faqat kichik lotin harflari, raqam va '-' bo'lishi kerak"),
  content: funnelContentInputSchema,
});

export type FunnelPack = z.infer<typeof funnelPackSchema>;

export function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${field}: ${issue.message}`;
    })
    .join("; ");
}

export function resolveLocalAssetPath(
  baseDir: string,
  relativeRef: string,
): { absPath: string; ext: string; mimeType: string } {
  const trimmed = relativeRef.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error(`Yaroqsiz fayl yo'li: "${relativeRef}"`);
  }
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    /^[A-Za-z]:/.test(trimmed)
  ) {
    throw new Error(`Faqat papka ichidagi nisbiy yo'l ruxsat etiladi: "${relativeRef}"`);
  }

  const normalizedSegments = trimmed.split(/[\\/]+/);
  if (normalizedSegments.some((seg) => seg === "..")) {
    throw new Error(`Papkadan tashqariga chiqish ("..") taqiqlangan: "${relativeRef}"`);
  }

  const resolvedBase = path.resolve(baseDir);
  const absPath = path.resolve(resolvedBase, trimmed);
  if (
    absPath !== resolvedBase &&
    !absPath.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error(`Papkadan tashqariga chiqish taqiqlangan: "${relativeRef}"`);
  }

  const ext = path.extname(absPath).toLowerCase();
  const mimeType = ALLOWED_ASSET_MIME_BY_EXT[ext];
  if (!mimeType) {
    throw new Error(
      `Ruxsat etilmagan rasm kengaytmasi "${ext || "(yo'q)"}" (${relativeRef}). Ruxsat etilgan: jpg, jpeg, png, webp`,
    );
  }

  return { absPath, ext, mimeType };
}

export interface ValidatedLocalAsset {
  localRef: string;
  absPath: string;
  ext: string;
  mimeType: string;
  sizeBytes: number;
  sha256Prefix: string;
  buffer: Buffer;
}

export function collectAndValidateLocalAssets(
  baseDir: string,
  content: FunnelContentInput,
): ValidatedLocalAsset[] {
  const refs: string[] = [];
  for (const img of content.images) {
    if (!isExternalOrRootUrl(img)) refs.push(img);
  }
  for (const rev of content.reviews) {
    if (rev.image && !isExternalOrRootUrl(rev.image)) refs.push(rev.image);
  }
  if (content.videoUrl && !isExternalOrRootUrl(content.videoUrl)) {
    refs.push(content.videoUrl);
  }

  const seen = new Set<string>();
  const assets: ValidatedLocalAsset[] = [];

  for (const localRef of refs) {
    if (seen.has(localRef)) continue;
    seen.add(localRef);

    const { absPath, ext, mimeType } = resolveLocalAssetPath(baseDir, localRef);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      throw new Error(`Fayl topilmadi: "${localRef}" (${absPath})`);
    }
    if (!stat.isFile()) {
      throw new Error(`Fayl emas: "${localRef}"`);
    }
    if (stat.size > MAX_ASSET_BYTES) {
      const mb = (stat.size / (1024 * 1024)).toFixed(2);
      throw new Error(
        `Rasm hajmi 3 MB dan katta: "${localRef}" (${mb} MB). Maksimal: 3 MB`,
      );
    }

    const buffer = fs.readFileSync(absPath);
    const sha256Prefix = createHash("sha256")
      .update(buffer)
      .digest("hex")
      .slice(0, 12);

    assets.push({
      localRef,
      absPath,
      ext,
      mimeType,
      sizeBytes: stat.size,
      sha256Prefix,
      buffer,
    });
  }

  return assets;
}

export function buildStorageObjectPath(
  workspaceSlug: string,
  funnelSlug: string,
  sha256Prefix: string,
  ext: string,
): string {
  const cleanExt = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return `${workspaceSlug}/${funnelSlug}/${sha256Prefix}${cleanExt}`;
}

export function buildPublicStorageUrl(
  supabaseUrl: string,
  bucket: string,
  objectPath: string,
): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${bucket}/${objectPath}`;
}

export function replaceContentAssetPaths(
  content: FunnelContentInput,
  urlByLocalRef: Record<string, string>,
): FunnelContent {
  const mapRef = (ref: string): string => {
    if (isExternalOrRootUrl(ref)) return ref;
    const mapped = urlByLocalRef[ref];
    if (!mapped) {
      throw new Error(`Lokal fayl uchun public URL topilmadi: "${ref}"`);
    }
    return mapped;
  };

  const replaced = {
    ...content,
    images: content.images.map(mapRef),
    videoUrl: content.videoUrl ? mapRef(content.videoUrl) : null,
    reviews: content.reviews.map((rev) => ({
      ...rev,
      image: rev.image ? mapRef(rev.image) : null,
    })),
  };

  return funnelContentSchema.parse(replaced);
}

export interface StorageBucketClient {
  getBucket(
    id: string,
  ): Promise<{ data: { public?: boolean } | null; error: { message?: string } | null }>;
  createBucket(
    id: string,
    options: {
      public: boolean;
      fileSizeLimit?: number;
      allowedMimeTypes?: string[];
    },
  ): Promise<{ error: { message?: string } | null }>;
}

export async function ensureFunnelMediaBucket(
  storage: StorageBucketClient,
): Promise<void> {
  const { data, error } = await storage.getBucket(FUNNEL_MEDIA_BUCKET);

  if (data && !error) {
    if (data.public !== true) {
      throw new Error(
        `Storage bucket '${FUNNEL_MEDIA_BUCKET}' mavjud, lekin public emas (public: false). O'zgartirilmadi — avval uni Supabase Storage'da public qiling.`,
      );
    }
    return;
  }

  const msg = error?.message?.toLowerCase() ?? "";
  const isNotFound =
    !data &&
    (msg.includes("not found") ||
      msg.includes("does not exist") ||
      msg.includes("404") ||
      msg === "");

  if (!isNotFound && error) {
    throw new Error(
      `Storage bucket '${FUNNEL_MEDIA_BUCKET}' tekshirishda xato: ${error.message}`,
    );
  }

  const { error: createErr } = await storage.createBucket(FUNNEL_MEDIA_BUCKET, {
    public: true,
    fileSizeLimit: MAX_ASSET_BYTES,
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
  });

  if (createErr) {
    throw new Error(
      `Storage bucket '${FUNNEL_MEDIA_BUCKET}' yaratishda xato: ${createErr.message}`,
    );
  }
}

export function validateImageMagicBytes(buffer: Buffer, ext: string): boolean {
  const lower = ext.toLowerCase();
  if (lower === ".jpg" || lower === ".jpeg") {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }
  if (lower === ".png") {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (lower === ".webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

export interface ValidatedUploadAsset {
  ext: string;
  contentType: string;
  sha256Prefix: string;
  size: number;
}

export function validateUploadedImageBuffer(
  buffer: Buffer,
  options: { fileName: string; mimeType?: string | null },
): ValidatedUploadAsset {
  if (buffer.length === 0) {
    throw new Error("Yuklanayotgan rasm bo'sh");
  }
  if (buffer.length > MAX_ASSET_BYTES) {
    throw new Error("Rasm hajmi 3 MB dan oshmasligi kerak");
  }

  const ext = path.extname(options.fileName).toLowerCase();
  const contentType = ALLOWED_ASSET_MIME_BY_EXT[ext];
  if (!contentType) {
    throw new Error("Faqat JPG, JPEG, PNG yoki WebP rasm yuklash mumkin");
  }

  const normalizedMime = options.mimeType?.trim().toLowerCase() ?? "";
  if (
    normalizedMime &&
    normalizedMime !== contentType &&
    !(ext === ".jpeg" && normalizedMime === "image/jpeg") &&
    !(ext === ".jpg" && normalizedMime === "image/jpg")
  ) {
    throw new Error("Rasm turi fayl kengaytmasiga mos emas");
  }

  if (!validateImageMagicBytes(buffer, ext)) {
    throw new Error("Fayl tarkibi haqiqiy JPG, PNG yoki WebP rasm emas");
  }

  const sha256Prefix = createHash("sha256")
    .update(buffer)
    .digest("hex")
    .slice(0, 12);

  return {
    ext,
    contentType,
    sha256Prefix,
    size: buffer.length,
  };
}
