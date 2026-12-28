export const ATTRIBUTION_STORAGE_KEY = "sellera_attribution";
export const VISITOR_COOKIE_NAME = "visitor_id";
export const FBC_COOKIE_NAME = "_fbc";
export const FBP_COOKIE_NAME = "_fbp";

const VISITOR_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 kun
const META_COOKIE_MAX_AGE_SEC = 90 * 24 * 60 * 60; // 90 kun

export interface UtmParams {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
}

export interface FbAttribution {
  campaignId?: string;
  adsetId?: string;
  adId?: string;
  fbclid?: string;
  fbc?: string;
  fbp?: string;
}

export interface StoredAttribution {
  utm: UtmParams;
  fb: FbAttribution;
  landingUrl?: string;
  capturedAt: string;
}

function cleanParam(value: string | null): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 256) : undefined;
}

/** fbclid bir necha yuz belgi bo'lishi mumkin. Kesilgan ID Meta uchun yaroqsiz, shuning uchun kesilmaydi. */
export const MAX_FBCLID_LENGTH = 1000;

function cleanClickId(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length <= MAX_FBCLID_LENGTH ? trimmed : undefined;
}

/**
 * Meta CAPI standarti bo'yicha _fbc formati: fb.1.<timestamp_ms>.<fbclid>
 */
export function buildFbc(fbclid: string, nowMs = Date.now()): string {
  return `fb.1.${nowMs}.${fbclid}`;
}

/**
 * Meta _fbp formati: fb.1.<timestamp_ms>.<10_raqam>
 */
export function buildFbp(nowMs = Date.now(), randomDigits?: string): string {
  const suffix =
    randomDigits ??
    String(Math.floor(1_000_000_000 + Math.random() * 9_000_000_000));
  return `fb.1.${nowMs}.${suffix}`;
}

/**
 * URL query string dan UTM va Meta (fbclid, fb_*) parametrlarini ajratib oladi.
 */
export function extractAttributionFromSearch(
  search: string,
  nowMs = Date.now(),
): { utm: UtmParams; fb: FbAttribution } {
  const params = new URLSearchParams(search);

  const utm: UtmParams = {};
  const source = cleanParam(params.get("utm_source"));
  const medium = cleanParam(params.get("utm_medium"));
  const campaign = cleanParam(params.get("utm_campaign"));
  const content = cleanParam(params.get("utm_content"));
  const term = cleanParam(params.get("utm_term"));

  if (source) utm.source = source;
  if (medium) utm.medium = medium;
  if (campaign) utm.campaign = campaign;
  if (content) utm.content = content;
  if (term) utm.term = term;

  const fb: FbAttribution = {};
  const campaignId = cleanParam(params.get("fb_campaign_id"));
  const adsetId = cleanParam(params.get("fb_adset_id"));
  const adId = cleanParam(params.get("fb_ad_id"));
  const fbclid = cleanClickId(params.get("fbclid"));

  if (campaignId) fb.campaignId = campaignId;
  if (adsetId) fb.adsetId = adsetId;
  if (adId) fb.adId = adId;
  if (fbclid) {
    fb.fbclid = fbclid;
    fb.fbc = buildFbc(fbclid, nowMs);
  }

  return { utm, fb };
}

/**
 * Eski sessionStorage atributsiyasi bilan yangi URL parametrlarini birlashtiradi.
 */
export function mergeAttribution(
  existing: StoredAttribution | null,
  incoming: { utm: UtmParams; fb: FbAttribution },
  landingUrl?: string,
  nowMs = Date.now(),
): StoredAttribution {
  return {
    utm: { ...(existing?.utm ?? {}), ...incoming.utm },
    fb: { ...(existing?.fb ?? {}), ...incoming.fb },
    landingUrl: landingUrl ?? existing?.landingUrl,
    capturedAt: new Date(nowMs).toISOString(),
  };
}

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = document.cookie.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    // Boshqa skript yozgan cookie'da yakka "%" bo'lishi mumkin
    return match[1];
  }
}

export function writeCookie(
  name: string,
  value: string,
  maxAgeSec: number,
): void {
  if (typeof document === "undefined") return;
  const secure =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAgeSec}; Path=/; SameSite=Lax${secure}`;
}

function generateVisitorId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `v_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * visitor_id cookie ni o'qiydi yoki 30 kunlik yangi ID yaratadi.
 */
export function ensureVisitorId(): string {
  const existing = readCookie(VISITOR_COOKIE_NAME);
  if (existing && existing.length <= 128) {
    return existing;
  }
  const created = generateVisitorId();
  writeCookie(VISITOR_COOKIE_NAME, created, VISITOR_COOKIE_MAX_AGE_SEC);
  return created;
}

/**
 * _fbp va _fbc cookie'larini sinxronlaydi (Meta Pixel/CAPI deduplication uchun).
 */
export function syncMetaCookies(
  fbclid?: string,
  nowMs = Date.now(),
): { fbp: string; fbc?: string } {
  let fbp = readCookie(FBP_COOKIE_NAME);
  if (!fbp) {
    fbp = buildFbp(nowMs);
    writeCookie(FBP_COOKIE_NAME, fbp, META_COOKIE_MAX_AGE_SEC);
  }

  let fbc = readCookie(FBC_COOKIE_NAME) ?? undefined;
  if (fbclid) {
    const existingClid = fbc?.split(".").slice(3).join(".");
    if (!fbc || existingClid !== fbclid) {
      fbc = buildFbc(fbclid, nowMs);
      writeCookie(FBC_COOKIE_NAME, fbc, META_COOKIE_MAX_AGE_SEC);
    }
  }

  return { fbp, fbc };
}

export function readStoredAttribution(): StoredAttribution | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAttribution;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      utm: parsed.utm ?? {},
      fb: parsed.fb ?? {},
      landingUrl: parsed.landingUrl,
      capturedAt: parsed.capturedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Buyurtma bilan yuboriladigan reklama belgilari. Ichki brauzer sessionStorage'ni bloklagan bo'lsa,
 * belgilar sahifa manzili va cookie'dan olinadi: aks holda lid reklamaga bog'lanmay qoladi.
 */
export function readOrderAttribution(): StoredAttribution | null {
  const stored = readStoredAttribution();
  if (stored || typeof window === "undefined") return stored;
  const { utm, fb } = extractAttributionFromSearch(window.location.search);
  const fbp = readCookie(FBP_COOKIE_NAME);
  const fbc = readCookie(FBC_COOKIE_NAME);
  return {
    utm,
    fb: { ...fb, ...(fbp ? { fbp } : {}), ...(fbc ? { fbc } : {}) },
    landingUrl: window.location.href,
    capturedAt: new Date().toISOString(),
  };
}

export function captureLandingAttribution(): {
  visitorId: string;
  attribution: StoredAttribution;
} {
  const nowMs = Date.now();
  const visitorId = ensureVisitorId();
  const search = typeof window !== "undefined" ? window.location.search : "";
  const landingUrl =
    typeof window !== "undefined" ? window.location.href : undefined;

  const existing = readStoredAttribution();
  const incoming = extractAttributionFromSearch(search, nowMs);
  const { fbp, fbc } = syncMetaCookies(
    incoming.fb.fbclid ?? existing?.fb.fbclid,
    nowMs,
  );

  const merged = mergeAttribution(
    existing,
    {
      utm: incoming.utm,
      fb: {
        ...incoming.fb,
        fbp,
        ...(fbc ? { fbc } : {}),
      },
    },
    landingUrl,
    nowMs,
  );

  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(
        ATTRIBUTION_STORAGE_KEY,
        JSON.stringify(merged),
      );
    } catch {
      // sessionStorage private rejimda cheklangan bo'lishi mumkin
    }
  }

  return { visitorId, attribution: merged };
}
