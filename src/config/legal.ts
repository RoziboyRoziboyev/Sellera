/**
 * Kompaniya huquqiy rekvizitlari.
 * Haqiqiy yuridik shaxs ro'yxatdan o'tkazilgach to'ldiriladi — to'qima ma'lumot yozilmaydi.
 */
export const MISSING_LEGAL_PLACEHOLDER = "[to'ldirilmagan]";

export interface LegalCompanyInfo {
  companyName: string;
  inn: string;
  address: string;
  phone: string;
  email: string;
}

export const LEGAL_COMPANY: LegalCompanyInfo = {
  companyName: "",
  inn: "",
  address: "",
  phone: "",
  email: "",
};

export function formatLegalField(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : MISSING_LEGAL_PLACEHOLDER;
}

export function getMissingLegalFields(
  company: LegalCompanyInfo = LEGAL_COMPANY,
): (keyof LegalCompanyInfo)[] {
  return (Object.keys(company) as (keyof LegalCompanyInfo)[]).filter(
    (key) => company[key].trim().length === 0,
  );
}

export function isLegalDraftBannerEnabled(): boolean {
  return process.env.NEXT_PUBLIC_LEGAL_DRAFT === "true";
}

let hasWarnedMissingLegal = false;

export function warnIfLegalIncomplete(
  company: LegalCompanyInfo = LEGAL_COMPANY,
): void {
  const missing = getMissingLegalFields(company);
  if (missing.length > 0 && !hasWarnedMissingLegal) {
    hasWarnedMissingLegal = true;
    console.warn(
      `[legal] Kompaniya rekvizitlari to'ldirilmagan (${missing.join(", ")}). src/config/legal.ts ni yangilang.`,
    );
  }
}
