export interface SecurityHeader {
  key: string;
  value: string;
}

export interface SecurityHeadersOptions {
  scope: "public" | "private";
  isDev: boolean;
  isPreview: boolean;
  isHttpsDeploy: boolean;
  supabaseHost?: string;
  sentryHost?: string;
}

const HOSTNAME_RE = /^[a-z0-9.-]+$/i;
const HOST_WITH_PORT_RE = /^[a-z0-9.-]+(?::\d+)?$/i;

/**
 * Supabase URL'dan xavfsiz hostname ni ajratadi.
 * Noto'g'ri yoki bo'sh qiymat bo'lsa `undefined` qaytaradi.
 */
export function resolveSupabaseHost(rawUrl?: string): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return undefined;
    }
    if (!HOSTNAME_RE.test(parsed.hostname)) {
      return undefined;
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Sentry DSN'dan xavfsiz hostname ni ajratadi (.ingest.sentry.io, .ingest.de.sentry.io, .ingest.us.sentry.io).
 * Noto'g'ri yoki bo'sh DSN bo'lsa `undefined` qaytaradi.
 */
export function resolveSentryHost(rawDsn?: string): string | undefined {
  return resolveSupabaseHost(rawDsn);
}

function normalizeHost(host?: string): string | undefined {
  const trimmed = host?.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes("://")) {
    return resolveSupabaseHost(trimmed);
  }
  if (!HOST_WITH_PORT_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed.toLowerCase();
}

/**
 * Hamma javoblar (shu jumladan `/api/*`) uchun bazaviy xavfsizlik sarlavhalari.
 * HSTS faqat `isHttpsDeploy` (masalan, Vercel preview/production) true bo'lganda yuboriladi.
 */
export function buildBaseSecurityHeaders(opts: {
  isHttpsDeploy: boolean;
}): SecurityHeader[] {
  const headers: SecurityHeader[] = [];

  if (opts.isHttpsDeploy) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains",
    });
  }

  headers.push(
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    },
    { key: "X-Frame-Options", value: "DENY" },
  );

  return headers;
}

/**
 * Nonce'siz CSP (landing 60s keshi va PPR bilan mos).
 * `upgrade-insecure-requests` faqat `isHttpsDeploy` true bo'lganda qo'shiladi.
 */
export function buildContentSecurityPolicy(
  opts: SecurityHeadersOptions,
): string {
  const isPublic = opts.scope === "public";
  const supabaseHost = normalizeHost(opts.supabaseHost);
  const sentryHost = normalizeHost(opts.sentryHost);

  const scriptSrc = ["'self'", "'unsafe-inline'"];
  if (isPublic) {
    scriptSrc.push(
      "https://connect.facebook.net",
      "https://challenges.cloudflare.com",
    );
  }
  if (opts.isDev) {
    scriptSrc.push("'unsafe-eval'");
  }
  if (opts.isPreview) {
    scriptSrc.push("https://vercel.live");
  }

  const imgSrc = ["'self'", "data:", "blob:"];
  if (isPublic) {
    imgSrc.push("https://www.facebook.com");
  }
  if (supabaseHost) {
    imgSrc.push(`https://${supabaseHost}`);
  }
  if (opts.isPreview) {
    imgSrc.push("https://vercel.live");
  }

  const connectSrc = ["'self'"];
  if (isPublic) {
    connectSrc.push(
      "https://www.facebook.com",
      "https://connect.facebook.net",
      "https://challenges.cloudflare.com",
    );
  }
  if (sentryHost) {
    connectSrc.push(`https://${sentryHost}`);
  }
  if (opts.isPreview) {
    connectSrc.push("https://vercel.live");
  }

  const frameSrc: string[] = [];
  if (isPublic) {
    frameSrc.push("https://challenges.cloudflare.com");
  }
  if (opts.isPreview) {
    frameSrc.push("https://vercel.live");
  }
  if (frameSrc.length === 0) {
    frameSrc.push("'none'");
  }

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${imgSrc.join(" ")}`,
    "font-src 'self' data:",
    `connect-src ${connectSrc.join(" ")}`,
    `frame-src ${frameSrc.join(" ")}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];

  if (opts.isHttpsDeploy) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

/**
 * Bazaviy sarlavhalar + Content-Security-Policy (yagona manba).
 */
export function buildSecurityHeaders(
  opts: SecurityHeadersOptions,
): SecurityHeader[] {
  return [
    ...buildBaseSecurityHeaders({ isHttpsDeploy: opts.isHttpsDeploy }),
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy(opts),
    },
  ];
}
