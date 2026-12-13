import { describe, expect, it } from "vitest";
import { tAdmin } from "@/lib/admin/i18n";
import { getMessages, t } from "@/lib/i18n";

describe("i18n", () => {
  it("returns uzbek strings from messages/uz.json by key", () => {
    expect(t("common.builtWith")).toBe("Sellera bilan yaratilgan");
    expect(t("errors.phone.prefix")).toBe("Bu O'zbekiston mobil raqami emas");
    expect("admin" in getMessages("uz")).toBe(false);
  });

  it("returns admin uzbek strings from messages/uz.admin.json via tAdmin", () => {
    expect(tAdmin("admin.brand")).toBe("Sellera Admin");
    expect(tAdmin("admin.orders.totalFound", { count: 42 })).toBe(
      "Jami: 42 ta buyurtma",
    );
  });
});
