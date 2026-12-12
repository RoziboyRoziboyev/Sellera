import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTokenWaiter } from "@/lib/turnstile-wait";

describe("createTokenWaiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves immediately when token arrives before timeout", async () => {
    const waiter = createTokenWaiter();
    const promise = waiter.wait(10_000);

    vi.advanceTimersByTime(600);
    waiter.resolve("cf-token-123");

    await expect(promise).resolves.toBe("cf-token-123");
  });

  it("returns null after timeout if token never arrives", async () => {
    const waiter = createTokenWaiter();
    const promise = waiter.wait(10_000);

    vi.advanceTimersByTime(9_999);
    waiter.resolve(null); // null token should not resolve early
    vi.advanceTimersByTime(1);

    await expect(promise).resolves.toBeNull();
  });

  it("cancels pending wait cleanly on unmount", async () => {
    const waiter = createTokenWaiter();
    const promise = waiter.wait(10_000);

    waiter.cancel();
    await expect(promise).resolves.toBeNull();
  });
});
