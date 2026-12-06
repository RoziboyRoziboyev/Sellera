import { buildSentryInitOptions } from "@/lib/sentry/options";

let captureRouterTransition:
  | ((href: string, navigationType: string) => void)
  | undefined;

if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN.trim();
  if (dsn) {
    void import("@sentry/nextjs").then((Sentry) => {
      const env =
        process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT?.trim() ||
        process.env.NODE_ENV ||
        "production";
      Sentry.init({
        ...buildSentryInitOptions(dsn, env),
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
      });
      captureRouterTransition = Sentry.captureRouterTransitionStart;
    });
  }
}

export function onRouterTransitionStart(
  href: string,
  navigationType: string,
) {
  if (captureRouterTransition) {
    captureRouterTransition(href, navigationType);
  }
}
