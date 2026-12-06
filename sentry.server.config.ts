import * as Sentry from "@sentry/nextjs";
import { buildSentryInitOptions } from "@/lib/sentry/options";
import { getSentryEnvironment } from "@/lib/sentry/sanitize";

const dsn = process.env.SENTRY_DSN?.trim();

if (dsn) {
  Sentry.init(buildSentryInitOptions(dsn, getSentryEnvironment()));
}
