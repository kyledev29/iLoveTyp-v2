import { defineConfig } from "vite";
import pkg from "./package.json";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import offline from "./scripts/offline-plugin.mjs";

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react(), tailwindcss(), offline()],
  worker: { format: "es" },
  // typst.ts ships wasm-bindgen glue that must not be pre-bundled.
  optimizeDeps: { exclude: ["@myriaddreamin/typst-ts-web-compiler", "@myriaddreamin/typst-ts-renderer"] },
});
