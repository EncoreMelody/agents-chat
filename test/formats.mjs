// Converts one real file of every format.  node test/formats.mjs <samples folder>
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import * as config from "../config.mjs";
import { createApp } from "../server/app.mjs";
import { FakeHerdr } from "./fake.mjs";

const dir = process.argv[2];
const tmp = mkdtempSync(join(tmpdir(), "agents-chat-"));
const app = await createApp({ config: { ...config, HTTP_PORT: 0, MQTT_PORT: 0, DATA_DIR: join(tmp, "data"), WORKSPACE: join(tmp, "ws"), PREVIEW_ROOTS: [dir], SHELL() {} }, herdr: new FakeHerdr({}), log() {} });
const base = `http://127.0.0.1:${app.port}`;
const api = async (p, b) => (await fetch(base + p, { method: "POST", headers: { "x-chat-token": app.token }, body: JSON.stringify(b) })).json();
const head = async (u) => { const r = await fetch(base + u); const b = Buffer.from(await r.arrayBuffer()); return `${r.status} ${r.headers.get("content-type")} ${b.length}B ${JSON.stringify(b.subarray(0, 8).toString("latin1"))}`; };
for (const name of readdirSync(dir)) {
  const path = join(dir, name);
  const t = Date.now();
  const f = await api("/api/open", { path });
  let out;
  if (["image", "html", "pdf", "video", "audio", "font"].includes(f.kind) && !/avi$/.test(name)) out = await head(f.url);
  else {
    const c = await api("/api/content", { path });
    out = c.error ? `!! ${c.error}` : c.pdf ? await head(c.pdf) : c.image ? await head(c.image) : c.video ? await head(c.video) : c.chapters ? `${JSON.stringify(c.chapters.map((x) => x.title))} ${await head(c.chapters[0].url)}` : JSON.stringify(c).slice(0, 330);
  }
  console.log(`${name} [${f.kind ?? f.error}] ${Date.now() - t}ms  ${out}`);
}
await app.close();
rmSync(tmp, { recursive: true, force: true });
process.exit(0);
