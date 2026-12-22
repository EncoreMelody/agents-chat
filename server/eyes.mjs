// Reads pictures for an agent whose own connection drops them. Hermes' subscription plug-in forwards text only, although
// the model itself can see: so the official agy command looks at the picture with the same model and writes down what is there.
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { extname, join } from "node:path";

export const isPicture = (p) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(p);

function run([file, ...args], { cwd, timeoutMs }) {
  return new Promise((ok, bad) => {
    // Without this, agy would report its own state to the Herdr terminal of the agent it helps.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^HC_/i.test(k)));
    const p = spawn(file, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const out = [];
    const t = setTimeout(() => { p.kill(); bad(new Error("看太久，已停止")); }, timeoutMs);
    p.stdout.on("data", (b) => out.push(b));
    p.on("error", (e) => { clearTimeout(t); bad(new Error(e.code === "ENOENT" ? "找不到看圖用的程式" : e.message)); });
    p.on("close", () => { clearTimeout(t); ok(Buffer.concat(out).toString("utf8")); }); // a failure is told inside the JSON
  });
}

/** settings: EYES in config.mjs.  dir: a folder of its own, so the helper starts next to the copies and nothing else. */
export async function look({ settings, dir, pictures, ask, start = run }) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    const files = pictures.map((p, i) => { const name = `${i + 1}${extname(p).toLowerCase()}`; copyFileSync(p, join(dir, name)); return name; });
    const out = await start([...settings.run, "-p", ask(files.map((f) => `- ${f}`).join("\n")), "--model", settings.model, "--sandbox", "--disable-slash-commands", "--output-format", "json"],
      { cwd: dir, timeoutMs: settings.timeoutSec * 1000 });
    let r;
    try { r = JSON.parse(out.split("\n").findLast((l) => l.startsWith("{"))); } catch { throw new Error("看不懂看圖程式的輸出"); }
    if (r.status !== "SUCCESS" || !r.response?.trim()) throw new Error(r.error || "看圖程式沒有回答");
    return r.response.trim();
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* still open somewhere: the next look clears it */ }
  }
}
