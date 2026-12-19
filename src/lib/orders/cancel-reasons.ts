export interface CancelReasonOption {
  code: CancelReasonCode;
  buttonText: string;
  label: string;
}

export const CANCEL_REASONS = [
  {
    code: "no_answer",
    buttonText: "📵 Javob bermadi",
    label: "Javob bermadi",
  },
  {
    code: "refused",
    buttonText: "🙅 Fikridan qaytdi",
    label: "Fikridan qaytdi",
  },
  {
    code: "expensive",
    buttonText: "💸 Qimmat",
    label: "Qimmat",
  },
  {
    code: "duplicate",
    buttonText: "🔁 Takroriy / xato",
    label: "Takroriy / xato",
  },
  {
    code: "other",
    buttonText: "❓ Boshqa",
    label: "Boshqa",
  },
] as const;

export type CancelReasonCode = (typeof CANCEL_REASONS)[number]["code"];

export const CANCEL_REASON_CODES: readonly CancelReasonCode[] =
  CANCEL_REASONS.map((item) => item.code);

export const CANCEL_ASK_TIMEOUT_SEC = 120;

const CANCEL_REASON_SET = new Set<string>(CANCEL_REASON_CODES);

export function isCancelReasonCode(value: unknown): value is CancelReasonCode {
  return typeof value === "string" && CANCEL_REASON_SET.has(value);
}

export function getCancelReasonLabel(
  code: string | null | undefined,
): string | null {
  if (!code) return null;
  const match = CANCEL_REASONS.find((item) => item.code === code);
  return match ? match.label : null;
}
