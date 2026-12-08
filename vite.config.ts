import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

export const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none';";

export function productionCspPlugin(): Plugin {
  return {
    name: "production-csp-connect-none",
    apply: "build",
    transformIndexHtml(html) {
      const meta = `<meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`;
      return html.replace("</head>", `  ${meta}\n  </head>`);
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), productionCspPlugin()],
});
