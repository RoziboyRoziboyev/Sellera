import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Authorization: Bearer <secret> sarlavhasini sha256 + timingSafeEqual bilan tekshiradi.
 * Sir bo'sh yoki mos kelmasa false qaytaradi.
 */
export function verifyBearerSecret(
  request: Request,
  expectedSecret: string | undefined,
): boolean {
  if (!expectedSecret) return false;

  const auth = request.headers.get("authorization");
  if (!auth || !auth.startsWith("Bearer ")) {
    return false;
  }
  const provided = auth.slice("Bearer ".length);
  if (!provided) return false;

  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expectedSecret).digest();
  return timingSafeEqual(a, b) && provided.length === expectedSecret.length;
}
