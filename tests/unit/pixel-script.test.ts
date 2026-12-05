import { describe, expect, it } from "vitest";
import { serializeJsonForScript } from "@/components/shop/PixelScript";

describe("serializeJsonForScript", () => {
  it("escapes </script>, angle brackets, and ampersands safely while remaining valid JSON", () => {
    const payload = {
      content_name: 'Watch </script><script>alert("xss")</script> & Co',
      value: 199000,
    };
    const serialized = serializeJsonForScript(payload);

    expect(serialized).not.toContain("</script>");
    expect(serialized).not.toContain("<script>");
    expect(serialized).toContain("\\u003c/script\\u003e");
    expect(JSON.parse(serialized)).toEqual(payload);
  });
});
