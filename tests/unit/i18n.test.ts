import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n";

describe("i18n.t", () => {
  it("returns uzbek strings by key", () => {
    expect(t("common.builtWith")).toBe("Sellera bilan yaratilgan");
    expect(t("errors.phone.prefix")).toBe("Bu O'zbekiston mobil raqami emas");
  });
});
