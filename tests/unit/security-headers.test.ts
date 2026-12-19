import { describe, expect, it } from "vitest";
import {
  buildBaseSecurityHeaders,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
  resolveSentryHost,
  resolveSupabaseHost,
  type SecurityHeader,
} from "@/config/security-headers";

function toMap(headers: SecurityHeader[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers) {
    out[h.key] = h.value;
  }
  return out;
}

function parseDirectives(csp: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.indexOf(" ");
    if (spaceIdx === -1) {
      out[trimmed] = "";
    } else {
      out[trimmed.slice(0, spaceIdx)] = trimmed.slice(spaceIdx + 1);
    }
  }
  return out;
}

describe("M23 — resolveSupabaseHost & resolveSentryHost", () => {
  it("extracts lowercase hostname from valid http/https URLs", () => {
    expect(resolveSupabaseHost("https://ABC.supabase.co/rest/v1")).toBe(
      "abc.supabase.co",
    );
    expect(resolveSupabaseHost("http://localhost:54321")).toBe("localhost");
  });

  it("extracts .de. and .us. Sentry ingest hosts and rejects invalid DSNs", () => {
    expect(
      resolveSentryHost("https://key123@o12345.ingest.de.sentry.io/456"),
    ).toBe("o12345.ingest.de.sentry.io");
    expect(
      resolveSentryHost("https://key123@o98765.ingest.us.sentry.io/789"),
    ).toBe("o98765.ingest.us.sentry.io");
    expect(resolveSentryHost("not-a-dsn")).toBeUndefined();
    expect(resolveSentryHost("")).toBeUndefined();
    expect(resolveSentryHost(undefined)).toBeUndefined();
  });

  it("returns undefined for empty, invalid, or non-http URLs", () => {
    expect(resolveSupabaseHost(undefined)).toBeUndefined();
    expect(resolveSupabaseHost("   ")).toBeUndefined();
    expect(resolveSupabaseHost("not-a-url")).toBeUndefined();
    expect(resolveSupabaseHost("javascript:alert(1)")).toBeUndefined();
  });
});

describe("M23 — buildBaseSecurityHeaders", () => {
  it("omits HSTS when isHttpsDeploy is false and never includes CSP", () => {
    const map = toMap(buildBaseSecurityHeaders({ isHttpsDeploy: false }));
    expect(map["Strict-Transport-Security"]).toBeUndefined();
    expect(map["Content-Security-Policy"]).toBeUndefined();
    expect(map["X-Content-Type-Options"]).toBe("nosniff");
    expect(map["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(map["Permissions-Policy"]).toBe(
      "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    );
    expect(map["X-Frame-Options"]).toBe("DENY");
  });

  it("includes HSTS without preload when isHttpsDeploy is true", () => {
    const map = toMap(buildBaseSecurityHeaders({ isHttpsDeploy: true }));
    expect(map["Strict-Transport-Security"]).toBe(
      "max-age=63072000; includeSubDomains",
    );
    expect(map["Strict-Transport-Security"]).not.toContain("preload");
    expect(map["Content-Security-Policy"]).toBeUndefined();
  });
});

describe("M23 — buildSecurityHeaders & CSP", () => {
  it("builds production public CSP with Pixel and Turnstile, no unsafe-eval or vercel.live", () => {
    const headers = buildSecurityHeaders({
      scope: "public",
      isDev: false,
      isPreview: false,
      isHttpsDeploy: true,
      supabaseHost: "fmqcewjnokhdnaxwvsmp.supabase.co",
    });
    const map = toMap(headers);
    const csp = map["Content-Security-Policy"]!;
    const d = parseDirectives(csp);

    expect(map["Strict-Transport-Security"]).toBe(
      "max-age=63072000; includeSubDomains",
    );
    expect(d["default-src"]).toBe("'self'");
    expect(d["script-src"]).toBe(
      "'self' 'unsafe-inline' https://connect.facebook.net https://challenges.cloudflare.com",
    );
    expect(d["style-src"]).toBe("'self' 'unsafe-inline'");
    expect(d["img-src"]).toBe(
      "'self' data: blob: https://www.facebook.com https://fmqcewjnokhdnaxwvsmp.supabase.co",
    );
    expect(d["font-src"]).toBe("'self' data:");
    expect(d["connect-src"]).toBe(
      "'self' https://www.facebook.com https://connect.facebook.net https://challenges.cloudflare.com",
    );
    expect(d["frame-src"]).toBe("https://challenges.cloudflare.com");
    expect(d["frame-ancestors"]).toBe("'none'");
    expect(d["object-src"]).toBe("'none'");
    expect(d["base-uri"]).toBe("'self'");
    expect(d["form-action"]).toBe("'self'");
    expect("upgrade-insecure-requests" in d).toBe(true);

    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("vercel.live");
    expect(csp).not.toContain("ingest.");
  });

  it("private CSP omits facebook and cloudflare and sets frame-src 'none'", () => {
    const headers = buildSecurityHeaders({
      scope: "private",
      isDev: false,
      isPreview: false,
      isHttpsDeploy: true,
      supabaseHost: "fmqcewjnokhdnaxwvsmp.supabase.co",
    });
    const csp = toMap(headers)["Content-Security-Policy"]!;
    const d = parseDirectives(csp);

    expect(csp).not.toContain("facebook");
    expect(csp).not.toContain("cloudflare");
    expect(d["script-src"]).toBe("'self' 'unsafe-inline'");
    expect(d["img-src"]).toBe(
      "'self' data: blob: https://fmqcewjnokhdnaxwvsmp.supabase.co",
    );
    expect(d["connect-src"]).toBe("'self'");
    expect(d["frame-src"]).toBe("'none'");
    expect(d["frame-ancestors"]).toBe("'none'");
    expect(d["object-src"]).toBe("'none'");
  });

  it("isHttpsDeploy toggles only HSTS and upgrade-insecure-requests; all other directives are identical", () => {
    const base = {
      scope: "public" as const,
      isDev: false,
      isPreview: false,
      supabaseHost: "abc.supabase.co",
      sentryHost: "o123.ingest.us.sentry.io",
    };

    const httpHeaders = toMap(
      buildSecurityHeaders({ ...base, isHttpsDeploy: false }),
    );
    const httpsHeaders = toMap(
      buildSecurityHeaders({ ...base, isHttpsDeploy: true }),
    );

    expect(httpHeaders["Strict-Transport-Security"]).toBeUndefined();
    expect(httpsHeaders["Strict-Transport-Security"]).toBe(
      "max-age=63072000; includeSubDomains",
    );

    const httpD = parseDirectives(httpHeaders["Content-Security-Policy"]!);
    const httpsD = parseDirectives(httpsHeaders["Content-Security-Policy"]!);

    expect("upgrade-insecure-requests" in httpD).toBe(false);
    expect("upgrade-insecure-requests" in httpsD).toBe(true);

    delete httpsD["upgrade-insecure-requests"];
    expect(httpsD).toEqual(httpD);
  });

  it("handles isDev, isPreview, and exact sentryHost (.de. / .us. / invalid)", () => {
    const devCsp = buildContentSecurityPolicy({
      scope: "public",
      isDev: true,
      isPreview: false,
      isHttpsDeploy: false,
    });
    const devD = parseDirectives(devCsp);
    expect(devD["script-src"]).toContain("'unsafe-eval'");
    expect(devCsp).not.toContain("vercel.live");
    expect("upgrade-insecure-requests" in devD).toBe(false);

    const previewDeCsp = buildContentSecurityPolicy({
      scope: "private",
      isDev: false,
      isPreview: true,
      isHttpsDeploy: true,
      sentryHost: resolveSentryHost("https://k@o123.ingest.de.sentry.io/1"),
    });
    const pD = parseDirectives(previewDeCsp);
    expect(pD["script-src"]).toContain("https://vercel.live");
    expect(pD["connect-src"]).toContain("https://vercel.live");
    expect(pD["connect-src"]).toContain("https://o123.ingest.de.sentry.io");
    expect(pD["connect-src"]).not.toContain("*.ingest");
    expect(pD["frame-src"]).toBe("https://vercel.live");
    expect(pD["img-src"]).toContain("https://vercel.live");
    expect(previewDeCsp).not.toContain("facebook");
    expect(previewDeCsp).not.toContain("cloudflare");
    expect(previewDeCsp).not.toContain("unsafe-eval");

    const usCsp = buildContentSecurityPolicy({
      scope: "public",
      isDev: false,
      isPreview: false,
      isHttpsDeploy: true,
      sentryHost: resolveSentryHost("https://k@o456.ingest.us.sentry.io/2"),
    });
    expect(parseDirectives(usCsp)["connect-src"]).toContain(
      "https://o456.ingest.us.sentry.io",
    );

    const invalidCsp = buildContentSecurityPolicy({
      scope: "public",
      isDev: false,
      isPreview: false,
      isHttpsDeploy: false,
      sentryHost: resolveSentryHost("not-a-valid-dsn"),
    });
    expect(invalidCsp).not.toContain("undefined");
    expect(invalidCsp).not.toContain("ingest.");
    expect(invalidCsp).not.toContain("  ");
  });

  it("omits undefined or empty tokens when supabaseHost is missing or invalid", () => {
    for (const host of [undefined, "", "   ", "bad host; evil"]) {
      const csp = buildContentSecurityPolicy({
        scope: "public",
        isDev: false,
        isPreview: false,
        isHttpsDeploy: false,
        supabaseHost: host,
      });
      const d = parseDirectives(csp);
      expect(d["img-src"]).toBe("'self' data: blob: https://www.facebook.com");
      expect(csp).not.toContain("undefined");
      expect(csp).not.toContain("  ");
      expect(csp).not.toContain("evil");
    }
  });
});
