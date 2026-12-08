import { describe, expect, it } from "vitest";
import { PRODUCTION_CSP, productionCspPlugin } from "../../vite.config.js";

describe("production CSP enforcement", () => {
  it("injects connect-src 'none' into the production HTML head", () => {
    expect(PRODUCTION_CSP).toContain("connect-src 'none'");
    const plugin = productionCspPlugin();
    const transform = plugin.transformIndexHtml;
    expect(typeof transform).toBe("function");
    if (typeof transform === "function") {
      const html = "<html><head><title>test</title></head><body></body></html>";
      const out = transform.call(
        {} as never,
        html,
        { path: "/index.html", filename: "index.html" } as never,
      );
      expect(typeof out).toBe("string");
      expect(String(out)).toContain("Content-Security-Policy");
      expect(String(out)).toContain("connect-src 'none'");
    }
  });
});
