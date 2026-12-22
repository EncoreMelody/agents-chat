// Writes the card list in AGENT_RULES.md from web/src/library.jsx, so the two cannot drift apart.
import { createServer } from "vite";
import { readFileSync, writeFileSync } from "node:fs";
const vite = await createServer({ configFile: "vite.config.mjs", server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true } });
const { library } = await vite.ssrLoadModule("/src/library.jsx");
const spec = library.toSpec();
await vite.close();
const lines = Object.entries(spec.components).map(([, c]) => `- \`${c.signature}\`${c.description ? ` ${c.description}` : ""}`);
if (process.argv.includes("--show")) console.log(JSON.stringify(spec).slice(0, 1500));
const p = "AGENT_RULES.md";
const s = readFileSync(p, "utf8");
const block = `<!-- COMPONENTS -->\n${lines.join("\n")}\n<!-- /COMPONENTS -->`;
writeFileSync(p, s.includes("<!-- /COMPONENTS -->") ? s.replace(/<!-- COMPONENTS -->[\s\S]*<!-- \/COMPONENTS -->/, () => block) : s.replace("<!-- COMPONENTS -->", () => block));
console.log(lines.join("\n"));
process.exit();
