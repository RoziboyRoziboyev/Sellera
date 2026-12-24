import { captureServerException } from "@/lib/sentry/capture";

/**
 * Yagona xato formati. API javoblari:
 *   { ok: true, data } yoki { ok: false, error: { code, message } }
 */

export const ERROR_CODES = {
  VALIDATION: 400,
  INVALID_PHONE: 400,
  TURNSTILE_FAILED: 403,
  NOT_FOUND: 404,
  FUNNEL_INACTIVE: 404,
  SUBSCRIPTION_INACTIVE: 403,
  CONFLICT: 409,
  PRICE_CHANGED: 409,
  INVALID_TRANSITION: 409,
  INVALID_OFFER: 422,
  PAYMENT_METHOD_DISABLED: 422,
  RATE_LIMITED: 429,
  PROVIDER_ERROR: 502,
  INTERNAL: 500,
  UNAUTHORIZED: 401,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_CODES[code];
    this.details = details;
  }
}

export type ApiOk<T> = { ok: true; data: T };
export type ApiErr = { ok: false; error: { code: ErrorCode; message: string } };

/** bigint'larni JSON'da string qilib yuboradi. */
function jsonReplacer(_key: string, value: unknown) {
  return typeof value === "bigint" ? value.toString() : value;
}

export function jsonOk<T>(data: T, init?: ResponseInit): Response {
  return new Response(JSON.stringify({ ok: true, data } satisfies ApiOk<T>, jsonReplacer), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...init?.headers },
  });
}

export function jsonError(error: unknown, init?: { headers?: HeadersInit }): Response {
  const appError =
    error instanceof AppError ? error : new AppError("INTERNAL", "Ichki xato. Keyinroq urinib ko'ring.");
  if (!(error instanceof AppError)) {
    console.error("[unhandled]", error);
    captureServerException(error, { tags: { source: "api" } });
  }
  const body: ApiErr = { ok: false, error: { code: appError.code, message: appError.message } };
  return new Response(JSON.stringify(body), {
    status: appError.status,
    headers: { "content-type": "application/json; charset=utf-8", ...init?.headers },
  });
}

/** Route handler'ni o'rab, xatolarni yagona formatga keltiradi. */
export function withErrors<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      return jsonError(error);
    }
  };
}
