import { describe, expect, it } from "vitest";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";

describe("isE2EFixturesEnabled production guard", () => {
  it("never enables fixtures when NODE_ENV or VERCEL_ENV is production", () => {
    expect(
      isE2EFixturesEnabled({
        SELLERA_E2E_FIXTURES: "1",
        NODE_ENV: "production",
      } as NodeJS.ProcessEnv),
    ).toBe(false);

    expect(
      isE2EFixturesEnabled({
        SELLERA_E2E_FIXTURES: "1",
        NODE_ENV: "development",
        VERCEL_ENV: "production",
      } as NodeJS.ProcessEnv),
    ).toBe(false);
  });

  it("stays disabled when SELLERA_E2E_FIXTURES is not '1'", () => {
    expect(
      isE2EFixturesEnabled({
        NODE_ENV: "development",
      } as NodeJS.ProcessEnv),
    ).toBe(false);
  });

  it("enables fixtures only when SELLERA_E2E_FIXTURES=1 outside production", () => {
    expect(
      isE2EFixturesEnabled({
        SELLERA_E2E_FIXTURES: "1",
        NODE_ENV: "development",
      } as NodeJS.ProcessEnv),
    ).toBe(true);

    expect(
      isE2EFixturesEnabled({
        SELLERA_E2E_FIXTURES: "1",
        NODE_ENV: "test",
        VERCEL_ENV: "preview",
      } as NodeJS.ProcessEnv),
    ).toBe(true);
  });
});
