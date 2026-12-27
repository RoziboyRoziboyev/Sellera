import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const E2E_DIR = path.join(__dirname, "../e2e");

describe("e2e testlar barqarorligi", () => {
  it("har bir spec React ulanishini kutadigan ./test dan foydalanadi", () => {
    const wrong = readdirSync(E2E_DIR)
      .filter((file) => file.endsWith(".spec.ts"))
      .filter((file) =>
        readFileSync(path.join(E2E_DIR, file), "utf8").includes('from "@playwright/test"'),
      );
    expect(wrong).toEqual([]);
  });
});
