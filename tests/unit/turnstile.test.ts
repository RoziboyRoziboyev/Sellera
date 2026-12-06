import { describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { verifyTurnstileToken } from "@/lib/turnstile";

describe("verifyTurnstileToken", () => {
  it("skips when TURNSTILE_SECRET_KEY is empty in development or test", async () => {
    const devRes = await verifyTurnstileToken(undefined, "203.0.113.1", {
      env: { NODE_ENV: "development" } as NodeJS.ProcessEnv,
    });
    expect(devRes).toEqual({ ok: true, skipped: true });

    const testRes = await verifyTurnstileToken(undefined, null, {
      env: { NODE_ENV: "test" } as NodeJS.ProcessEnv,
    });
    expect(testRes).toEqual({ ok: true, skipped: true });
  });

  it("rejects when TURNSTILE_SECRET_KEY is empty in production", async () => {
    await expect(
      verifyTurnstileToken("some-token", "203.0.113.1", {
        env: { NODE_ENV: "production" } as NodeJS.ProcessEnv,
      }),
    ).rejects.toMatchObject({
      code: "TURNSTILE_FAILED",
      status: 403,
    });

    await expect(
      verifyTurnstileToken("some-token", "203.0.113.1", {
        env: {
          NODE_ENV: "development",
          VERCEL_ENV: "production",
        } as NodeJS.ProcessEnv,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("rejects when secret is configured and token is missing", async () => {
    const fetchMock = vi.fn();
    await expect(
      verifyTurnstileToken("", "203.0.113.1", {
        env: {
          NODE_ENV: "test",
          TURNSTILE_SECRET_KEY: "secret-key",
        } as NodeJS.ProcessEnv,
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: "TURNSTILE_FAILED", status: 403 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes when Cloudflare siteverify returns success: true", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const res = await verifyTurnstileToken("valid-token", "203.0.113.9", {
      env: {
        NODE_ENV: "production",
        TURNSTILE_SECRET_KEY: "secret-key",
      } as NodeJS.ProcessEnv,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res).toEqual({ ok: true, skipped: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(String(init.body)).toContain("secret=secret-key");
    expect(String(init.body)).toContain("response=valid-token");
    expect(String(init.body)).toContain("remoteip=203.0.113.9");
  });

  it("rejects when Cloudflare returns success: false or request fails", async () => {
    const failFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: false }), { status: 200 }),
    );

    await expect(
      verifyTurnstileToken("bad-token", null, {
        env: {
          NODE_ENV: "production",
          TURNSTILE_SECRET_KEY: "secret-key",
        } as NodeJS.ProcessEnv,
        fetchImpl: failFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: "TURNSTILE_FAILED", status: 403 });

    const errorFetch = vi.fn().mockRejectedValue(new Error("network down"));
    await expect(
      verifyTurnstileToken("bad-token", null, {
        env: {
          NODE_ENV: "production",
          TURNSTILE_SECRET_KEY: "secret-key",
        } as NodeJS.ProcessEnv,
        fetchImpl: errorFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: "TURNSTILE_FAILED", status: 403 });
  });
});
