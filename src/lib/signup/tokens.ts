import { createHash, randomBytes } from "node:crypto";

export const SIGNUP_COOKIE = "sellera_signup";
export const SIGNUP_COOKIE_PATH = "/api/kabinet/signup";
export const SIGNUP_TTL_SEC = 30 * 60;
export const SIGNUP_START_PREFIX = "reg_";

export function createSignupToken(): string {
  return randomBytes(24).toString("base64url");
}

/** Bazada tokenning o'zi emas, faqat xeshi saqlanadi. */
export function hashSignupToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
