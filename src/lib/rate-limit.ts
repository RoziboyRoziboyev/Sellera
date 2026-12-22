import { isIP } from "node:net";
import { adminDb } from "@/lib/db/admin";
import { AppError } from "@/lib/errors";
import { t } from "@/lib/i18n";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Xotira asosidagi rate limiter (visits 60/daq va E2E fixture rejimi uchun).
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  nowMs = Date.now(),
): RateLimitResult {
  if (buckets.size > 10_000) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= nowMs) {
        buckets.delete(bucketKey);
      }
    }
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= nowMs) {
    buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSec: 0,
    };
  }

  if (existing.count >= limit) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing.resetAt - nowMs) / 1000),
    );
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSec: 0,
  };
}

export function resetRateLimitStore(): void {
  buckets.clear();
}

export function extractClientIp(request: Request): string {
  return extractValidClientIp(request) ?? "unknown";
}

/**
 * x-forwarded-for ning birinchi qiymatini (bo'lmasa x-real-ip) oladi.
 * Postgres inet turiga yaroqsiz bo'lsa null qaytaradi.
 */
export function extractValidClientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && isIP(first) !== 0) {
      return first;
    }
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && isIP(realIp) !== 0) {
    return realIp;
  }

  return null;
}

export function orderIpRateLimitKey(ip: string): string {
  return `ord:ip:${ip}`;
}

/** Robot tekshiruvidan o'tmagan urinishlar uchun alohida, qattiqroq hisoblagichlar. */
export function orderUnverifiedIpRateLimitKey(ip: string): string {
  return `ord:unv:ip:${ip}`;
}

export function orderUnverifiedFunnelRateLimitKey(funnelId: string): string {
  return `ord:unv:fn:${funnelId}`;
}

export function orderPhoneRateLimitKey(phone: string): string {
  return `ord:ph:${phone}`;
}

/**
 * Buyurtmalar uchun Postgres asosidagi atomik rate limit (0003_m2_lead.sql -> rate_limit_hit).
 */
export async function hitPostgresRateLimit(
  key: string,
  windowSec: number,
  max: number,
): Promise<boolean> {
  const db = adminDb();
  const { data, error } = await db.rpc("rate_limit_hit", {
    p_key: key,
    p_window_sec: windowSec,
    p_max: max,
  });

  if (error) {
    throw new AppError("INTERNAL", t("errors.generic"), error.message);
  }

  return Boolean(data);
}
