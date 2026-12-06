import { afterEach, describe, expect, it } from "vitest";
import {
  formatLegalField,
  getMissingLegalFields,
  isLegalDraftBannerEnabled,
  LEGAL_COMPANY,
  MISSING_LEGAL_PLACEHOLDER,
} from "@/config/legal";

describe("Huquqiy rekvizitlar va draft bayrog'i", () => {
  const originalDraft = process.env.NEXT_PUBLIC_LEGAL_DRAFT;

  afterEach(() => {
    if (originalDraft === undefined) {
      delete process.env.NEXT_PUBLIC_LEGAL_DRAFT;
    } else {
      process.env.NEXT_PUBLIC_LEGAL_DRAFT = originalDraft;
    }
  });

  it("bo'sh rekvizitlar uchun '[to'ldirilmagan]' qaytaradi", () => {
    expect(formatLegalField("")).toBe(MISSING_LEGAL_PLACEHOLDER);
    expect(formatLegalField("   ")).toBe(MISSING_LEGAL_PLACEHOLDER);
    expect(formatLegalField("Sellera MChJ")).toBe("Sellera MChJ");
  });

  it("LEGAL_COMPANY bo'sh konstantalar bo'lishi kerak (to'qima emas)", () => {
    const missing = getMissingLegalFields(LEGAL_COMPANY);
    expect(missing).toEqual(["companyName", "inn", "address", "phone", "email"]);
  });

  it("draft belgisi faqat NEXT_PUBLIC_LEGAL_DRAFT=true bo'lganda ko'rinadi", () => {
    delete process.env.NEXT_PUBLIC_LEGAL_DRAFT;
    expect(isLegalDraftBannerEnabled()).toBe(false);

    process.env.NEXT_PUBLIC_LEGAL_DRAFT = "false";
    expect(isLegalDraftBannerEnabled()).toBe(false);

    process.env.NEXT_PUBLIC_LEGAL_DRAFT = "true";
    expect(isLegalDraftBannerEnabled()).toBe(true);
  });
});
