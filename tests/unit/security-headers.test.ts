import { describe, expect, it } from "vitest";
import {
  buildBaseSecurityHeaders,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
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

describe("M23 — resolveSupabaseHost", () => {
  it("extracts lowercase hostname from valid http/https URLs", () => {
    expect(resolveSupabaseHost("https://ABC.supabase.co/rest/v1")).toBe(
      "abc.supabase.co",
    );
    expect(resolveSupabaseHost("http://localhost:54321")).toBe("localhost");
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
      sentryEnabled: false,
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
    expect(csp).not.toContain("ingest.sentry.io");
  });

  it("private CSP omits facebook and cloudflare and sets frame-src 'none'", () => {
    const headers = buildSecurityHeaders({
      scope: "private",
      isDev: false,
      isPreview: false,
      isHttpsDeploy: true,
      supabaseHost: "fmqcewjnokhdnaxwvsmp.supabase.co",
      sentryEnabled: false,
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
      sentryEnabled: true,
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

  it("handles isDev, isPreview, and sentryEnabled flags accurately", () => {
    const devCsp = buildContentSecurityPolicy({
      scope: "public",
      isDev: true,
      isPreview: false,
      isHttpsDeploy: false,
      sentryEnabled: false,
    });
    const devD = parseDirectives(devCsp);
    expect(devD["script-src"]).toContain("'unsafe-eval'");
    expect(devCsp).not.toContain("vercel.live");
    expect("upgrade-insecure-requests" in devD).toBe(false);

    const previewPrivateCsp = buildContentSecurityPolicy({
      scope: "private",
      isDev: false,
      isPreview: true,
      isHttpsDeploy: true,
      sentryEnabled: true,
    });
    const pD = parseDirectives(previewPrivateCsp);
    expect(pD["script-src"]).toContain("https://vercel.live");
    expect(pD["connect-src"]).toContain("https://vercel.live");
    expect(pD["connect-src"]).toContain("https://*.ingest.sentry.io");
    expect(pD["connect-src"]).toContain("https://*.ingest.de.sentry.io");
    expect(pD["frame-src"]).toBe("https://vercel.live");
    expect(pD["img-src"]).toContain("https://vercel.live");
    expect(previewPrivateCsp).not.toContain("facebook");
    expect(previewPrivateCsp).not.toContain("cloudflare");
    expect(previewPrivateCsp).not.toContain("unsafe-eval");
  });

  it("omits undefined or empty tokens when supabaseHost is missing or invalid", () => {
    for (const host of [undefined, "", "   ", "bad host; evil"]) {
      const csp = buildContentSecurityPolicy({
        scope: "public",
        isDev: false,
        isPreview: false,
        isHttpsDeploy: false,
        supabaseHost: host,
        sentryEnabled: false,
      });
      const d = parseDirectives(csp);
      expect(d["img-src"]).toBe("'self' data: blob: https://www.facebook.com");
      expect(csp).not.toContain("undefined");
      expect(csp).not.toContain("  ");
      expect(csp).not.toContain("evil");
    }
  });
});
