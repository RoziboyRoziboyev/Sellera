import * as Sentry from "@sentry/nextjs";
import { getSentryEnvironment, sanitizeSentryEvent } from "@/lib/sentry/sanitize";

const dsn = process.env.SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init({
    dsn,
    environment: getSentryEnvironment(),
    tracesSampleRate: 0.1,
    beforeSend(event) {
      return sanitizeSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
    },
  });
}
