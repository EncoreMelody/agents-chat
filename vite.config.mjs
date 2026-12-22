import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import pkg from "./package.json" with { type: "json" };

process.env.DO_NOT_TRACK = "1";
process.env.OPENUI_TELEMETRY_DISABLED = "1";

export default defineConfig({
  root: "web",
  plugins: [react()],
  define: { __PAGE_VERSION__: JSON.stringify(pkg.version) }, // lets an open page notice that the bridge was updated
  // OpenUI loads its devtools panel by itself in development: replace it with an empty module.
  resolve: { alias: { "@openuidev/devtools": fileURLToPath(new URL("./web/src/stubs/devtools.jsx", import.meta.url)) } },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
