/**
 * Server tomonidagi kutilmagan xatolarni (route handler, outbox worker, cron)
 * faqat SENTRY_DSN mavjud bo'lganda Sentry'ga yuboradi.
 */
export function captureServerException(
  error: unknown,
  context?: { tags?: Record<string, string>; extra?: Record<string, unknown> },
): void {
  if (!process.env.SENTRY_DSN?.trim()) {
    return;
  }

  void import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.captureException(error, {
        tags: context?.tags,
        extra: context?.extra,
      });
    })
    .catch(() => {
      // Sentry yuklanmasa ham asosiy oqim buzilmasin
    });
}
