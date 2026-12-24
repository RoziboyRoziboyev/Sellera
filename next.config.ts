import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import {
  buildBaseSecurityHeaders,
  buildSecurityHeaders,
  resolveSentryHost,
  resolveSupabaseHost,
} from "./src/config/security-headers";

const supabaseHost = resolveSupabaseHost(process.env.NEXT_PUBLIC_SUPABASE_URL);
const isDev = process.env.NODE_ENV === "development";
const isPreview = process.env.VERCEL_ENV === "preview";
const isHttpsDeploy = Boolean(process.env.VERCEL_ENV?.trim());
const sentryHost = resolveSentryHost(process.env.NEXT_PUBLIC_SENTRY_DSN);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  async redirects() {
    // Sotuvchi yodda qoladigan qisqa manzil. Vaqtincha (307): keyin alohida sahifa bo'lishi mumkin.
    return [{ source: "/login", destination: "/kabinet/login", permanent: false }];
  },
  async headers() {
    const publicHeaders = buildSecurityHeaders({
      scope: "public",
      isDev,
      isPreview,
      isHttpsDeploy,
      supabaseHost,
      sentryHost,
    });
    const privateHeaders = buildSecurityHeaders({
      scope: "private",
      isDev,
      isPreview,
      isHttpsDeploy,
      supabaseHost,
      sentryHost,
    });
    const apiHeaders = buildBaseSecurityHeaders({ isHttpsDeploy });

    return [
      {
        source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
        headers: publicHeaders,
      },
      {
        source: "/admin",
        headers: privateHeaders,
      },
      {
        source: "/admin/:path*",
        headers: privateHeaders,
      },
      {
        source: "/kabinet",
        headers: privateHeaders,
      },
      {
        source: "/kabinet/:path*",
        headers: privateHeaders,
      },
      {
        source: "/api/:path*",
        headers: apiHeaders,
      },
    ];
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: supabaseHost
      ? [
          {
            protocol: "https",
            hostname: supabaseHost,
            pathname: "/storage/v1/object/public/**",
          },
        ]
      : [],
  },
  turbopack: {
    root: process.cwd(),
    ...(!process.env.NEXT_PUBLIC_SENTRY_DSN?.trim()
      ? {
          resolveAlias: {
            "@sentry/nextjs": {
              browser: "./src/lib/sentry/noop-client.ts",
            },
          },
        }
      : {}),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN
  ? withSentryConfig(nextConfig, {
      silent: true,
      sourcemaps: {
        disable: !process.env.SENTRY_AUTH_TOKEN,
      },
      webpack: {
        treeshake: {
          removeDebugLogging: true,
        },
      },
    })
  : nextConfig;
