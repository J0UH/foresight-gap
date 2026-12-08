import { describe, expect, it } from "vitest";
import { PRODUCTION_CSP, productionCspPlugin } from "../../vite.config.js";

describe("production CSP enforcement", () => {
  it("injects connect-src 'none' without unsafe-inline as the first tag in head", () => {
    expect(PRODUCTION_CSP).toContain("connect-src 'none'");
    expect(PRODUCTION_CSP).not.toContain("unsafe-inline");
    const plugin = productionCspPlugin();
    const transform = plugin.transformIndexHtml;
    expect(typeof transform).toBe("function");
    if (typeof transform === "function") {
      const html = "<html><head><title>test</title></head><body></body></html>";
      const out = String(
        transform.call({} as never, html, { path: "/index.html", filename: "index.html" } as never),
      );
      expect(out).toContain("Content-Security-Policy");
      expect(out).toContain("connect-src 'none'");
      expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("<title>"));
    }
  });
});
