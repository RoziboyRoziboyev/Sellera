import { describe, expect, it } from "vitest";
import { describeAccess, toTashkentDay } from "@/lib/admin/access-label";
import {
  canSell,
  expiryWarning,
  getAccessState,
  parseWorkspaceAccess,
  UNLIMITED_ACCESS,
  type WorkspaceAccess,
} from "@/lib/access";
import { slugifyName, withSlugSuffix } from "@/lib/signup/slug";

const UNTIL = "2026-12-31T19:00:00.000Z"; // Toshkentda 1-yanvar 00:00
const untilMs = Date.parse(UNTIL);
const trial: WorkspaceAccess = {
  plan: "pro",
  isTrial: true,
  accessUntil: UNTIL,
  blocked: false,
};

describe("M32 PR-A: muddat holati", () => {
  it("eski do'kon (null) muddatsiz sotadi", () => {
    expect(getAccessState(UNLIMITED_ACCESS, untilMs)).toEqual({ status: "unlimited" });
    expect(canSell(parseWorkspaceAccess({}), untilMs)).toBe(true);
  });

  it("chegara SQL bilan bir xil: tugash lahzasida sotilmaydi", () => {
    expect(canSell(trial, untilMs - 1)).toBe(true);
    expect(canSell(trial, untilMs)).toBe(false);
  });

  it("qolgan kun yuqoriga yaxlitlanadi", () => {
    expect(getAccessState(trial, untilMs - 14 * 86_400_000)).toEqual({
      status: "active",
      daysLeft: 14,
    });
    expect(getAccessState(trial, untilMs - 60_000)).toEqual({ status: "active", daysLeft: 1 });
  });

  it("blok muddatdan ustun", () => {
    expect(getAccessState({ ...trial, blocked: true }, untilMs - 1000).status).toBe("blocked");
  });

  it("panel yorlig'i oxirgi ish kunini ko'rsatadi", () => {
    expect(describeAccess({ ...trial, isTrial: false }, untilMs - 1000)).toEqual({
      text: "Pro, 31.12.2026 gacha",
      filter: "paid",
    });
    expect(describeAccess(trial, untilMs).filter).toBe("expired");
    expect(describeAccess(UNLIMITED_ACCESS).filter).toBeNull();
    expect(toTashkentDay(untilMs)).toBe("2027-01-01");
  });
});

describe("M32 PR-A: nomdan havola", () => {
  it.each([
    ["Dilshod Shop", "dilshod-shop"],
    ["Гўзал дўкон", "gozal-dokon"],
    ["O‘zbek do'koni", "ozbek-dokoni"],
    ["!!!", "dokon"],
    ["Admin", "admin-dokon"],
    ["  Ёш  ", "yosh"],
  ])("%s → %s", (name, slug) => {
    expect(slugifyName(name)).toBe(slug);
  });

  it("uzun nom kesiladi va chiziqcha bilan tugamaydi", () => {
    const slug = slugifyName("a".repeat(39) + " bbb");
    expect(slug).toBe("a".repeat(39));
    expect(withSlugSuffix("shop", () => 1234)).toBe("shop-434");
  });
});

it("shows the exact Tashkent deadline in the last 72, 24 and 1 hours", () => {
  const hour = 3600000;
  const warning = (hours: number) => expiryWarning(trial, untilMs - hours * hour);
  expect(warning(73)).toBeNull();
  expect(warning(72)).toEqual({ time: "01.01.2027 00:00", urgent: false, today: false });
  expect(warning(24)?.today).toBe(true);
  expect(warning(1)?.urgent).toBe(true);
  expect(warning(0)).toBeNull();
  expect(expiryWarning(UNLIMITED_ACCESS, untilMs)).toBeNull();
  expect(expiryWarning({ ...trial, blocked: true }, untilMs - hour)).toBeNull();
});
