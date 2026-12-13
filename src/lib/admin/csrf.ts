function parseOrigin(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * POST /api/admin/login va /api/admin/logout uchun CSRF himoyasi:
 * Origin (bo'lmasa Referer) NEXT_PUBLIC_SITE_URL yoki so'rov host'i bilan bir xil bo'lishi shart.
 */
export function isSameOriginRequest(
  request: Request,
  siteUrlEnv = process.env.NEXT_PUBLIC_SITE_URL,
): boolean {
  const sourceHeader =
    request.headers.get("origin")?.trim() ||
    request.headers.get("referer")?.trim();
  const sourceOrigin = parseOrigin(sourceHeader);
  if (!sourceOrigin) {
    return false;
  }

  const allowedOrigins = new Set<string>();
  const requestOrigin = parseOrigin(request.url);
  if (requestOrigin) {
    allowedOrigins.add(requestOrigin);
  }

  const configuredOrigin = parseOrigin(siteUrlEnv);
  if (configuredOrigin) {
    allowedOrigins.add(configuredOrigin);
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost && /^[a-z0-9.-]+(?::\d+)?$/i.test(forwardedHost)) {
    const rawProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const proto = rawProto === "http" || rawProto === "https" ? rawProto : "https";
    const forwardedOrigin = parseOrigin(`${proto}://${forwardedHost}`);
    if (forwardedOrigin) {
      allowedOrigins.add(forwardedOrigin);
    }
  }

  return allowedOrigins.has(sourceOrigin);
}
