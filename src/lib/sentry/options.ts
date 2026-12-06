import { sanitizeSentryEvent } from "@/lib/sentry/sanitize";

/**
 * Sentry v11 da default `dataCollection` IP, cookie, header, HTTP body,
 * DB query data, queue va stack frame o'zgaruvchilarini yig'adi.
 * Shaxsiy ma'lumotlar sizishini oldini olish uchun hammasi o'chiriladi.
 */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [] as [],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
} as const;

export function buildSentryInitOptions(dsn: string, environment: string) {
  return {
    dsn,
    environment,
    tracesSampleRate: 0.1,
    dataCollection: SENTRY_DATA_COLLECTION,
    beforeSend<T>(event: T): T {
      return sanitizeSentryEvent(
        event as unknown as Record<string, unknown>,
      ) as unknown as T;
    },
    beforeSendTransaction<T>(event: T): T {
      return sanitizeSentryEvent(
        event as unknown as Record<string, unknown>,
      ) as unknown as T;
    },
  };
}
