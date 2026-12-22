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
const old = readFileSync(p, "utf8");
const crlf = old.includes("\r\n"); // git on Windows may check it out that way: keep it, or the file always looks changed
const s = old.replaceAll("\r\n", "\n");
const block = `<!-- COMPONENTS -->\n${lines.join("\n")}\n<!-- /COMPONENTS -->`;
const now = s.includes("<!-- /COMPONENTS -->") ? s.replace(/<!-- COMPONENTS -->[\s\S]*<!-- \/COMPONENTS -->/, () => block) : s.replace("<!-- COMPONENTS -->", () => block);
if (now !== s) writeFileSync(p, crlf ? now.replaceAll("\n", "\r\n") : now);
console.log(lines.join("\n"));
process.exit();
