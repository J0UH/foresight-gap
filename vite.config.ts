import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function productionCspPlugin(): Plugin {
  return {
    name: "production-csp-connect-none",
    apply: "build",
    transformIndexHtml(html) {
      const csp =
        '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; font-src \'self\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\';" />';
      return html.replace("</head>", `  ${csp}\n  </head>`);
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), productionCspPlugin()],
});
