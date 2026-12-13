import { describe, expect, it } from "vitest";
import { sanitizeAdminError } from "@/lib/admin/sanitize";

describe("sanitizeAdminError", () => {
  it("redacts phones, telegram bot tokens, bearer tokens, and query secrets", () => {
    const raw =
      "Failed POST https://api.telegram.org/bot123456:AAFakeSecretToken_xyz/sendMessage?access_token=topsecret for +998 90 123 45 67 Authorization: Bearer jwt_secret_123";
    const cleaned = sanitizeAdminError(raw);
    expect(cleaned).not.toBeNull();
    expect(cleaned).not.toContain("AAFakeSecretToken_xyz");
    expect(cleaned).not.toContain("topsecret");
    expect(cleaned).not.toContain("90 123 45 67");
    expect(cleaned).not.toContain("jwt_secret_123");
    expect(cleaned).toContain("bot[REDACTED]");
    expect(cleaned).toContain("[REDACTED_PHONE]");
  });

  it("truncates overly long error messages and handles null/empty values", () => {
    expect(sanitizeAdminError("")).toBeNull();
    expect(sanitizeAdminError("   ")).toBeNull();
    expect(sanitizeAdminError(null)).toBeNull();
    expect(sanitizeAdminError("a".repeat(500), 100)).toHaveLength(100);
  });
});
