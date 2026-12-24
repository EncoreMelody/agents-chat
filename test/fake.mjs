// A Herdr stand-in: agents are functions that get the wake-up line and may write files.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mqtt from "mqtt";
import "./plain.mjs";
import * as real from "../config.mjs";
import { createApp } from "../server/app.mjs";

export const NEVER = real.PAGE.never;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timeout: ${fn}`); await sleep(40); }
}

export class FakeHerdr {
  constructor(agents, offline = []) { this.agents = agents; this.terminals = {}; this.sent = []; this.reachable = true; for (const n of Object.keys(agents)) if (!offline.includes(n)) this.up(n); }
  up(n) { this.terminals[n] = { name: `chat-${n}`, address: `t-${n}`, state: "idle", kind: null, turn: 0, created: 0 }; }
  async start() {} stop() {} async refresh() {}
  // A terminal of the owner: own = { address, pid, created, info }
  async owners() { return this.own ? [this.own.info] : []; }
  async find(test) { return this.own && await test(this.own.info) ? { address: this.own.address, pid: this.own.pid, created: 1 } : null; }
  link(n, l) { (this.links ??= {})[n] = l; this.up(n); Object.assign(this.terminals[n], { address: l.address, linked: true }); }
  unlink(n) { delete this.links?.[n]; delete this.terminals[n]; }
  // A question like the real ones: a list with a cursor, at the bottom of the screen.
  ask(n, lines, options, then) { this.dialogs ??= {}; this.dialogs[n] = { lines, options, at: 0, then }; const t = this.terminals[n]; t.state = "blocked"; t.kind = "permission"; this.onChange?.(); }
  async read(n) { const d = this.dialogs?.[n]; if (!d) return `> \n  model ${this.model?.[n] ?? "first"} |`; return [...d.lines, ...(d.options.length ? d.options.map((o, i) => `${i === d.at ? " ❯" : "  "} ${i + 1}. ${o}`) : []), "", " esc to cancel"].join("\n"); }
  async keys(n, key) {
    (this.pressed ??= []).push(`${n}:${key}`);
    const d = this.dialogs?.[n]; if (!d) return;
    if (key === "down") d.at = Math.min(d.at + 1, d.options.length - 1);
    if (key === "up") d.at = Math.max(d.at - 1, 0);
    if (key === "enter" || key === "y") { delete this.dialogs[n]; const t = this.terminals[n]; t.state = "working"; t.kind = null; d.then?.(d.at + 1); }
  }
  async info(n) { return { session: `s-${n}` }; }
  async close(n) { (this.closed ??= []).push(n); delete this.terminals[n]; this.onChange?.(); }
  async launch(n, argv) {
    (this.argvs ??= []).push([n, ...argv]);
    this.launches = [...(this.launches ?? []), n];
    if (this.running) throw new Error("two launches at once");
    this.running = true; await sleep(30); this.running = false;
    if (this.busyFor-- > 0) throw Object.assign(new Error("wait"), { tryLater: true });
    if (this.broken === n) throw new Error("cannot start");
    if (this.dies?.(argv)) return;
    this.model = { ...this.model, [n]: argv[argv.indexOf("-m") + 1] };
    this.up(n);
  }
  async send(n, line) {
    if (this.dialog === n) throw Object.assign(new Error("exit 1"), { stdout: '{"error":{"kind":"blocked"}}', stderr: "" });
    if (this.draft === n) { this.draftTries = (this.draftTries ?? 0) + 1; throw Object.assign(new Error("timeout"), { killed: true }); }
    this.sent.push({ n, line });
    const t = this.terminals[n];
    t.state = "working"; t.turn++; this.onChange?.();
    const [, inbox, reply] = /Read (\S+) then reply by writing the file (\S+)/.exec(line);
    setTimeout(async () => {
      const text = readFileSync(inbox, "utf8");
      await this.agents[n]({ text, reply, inbox, terminal: t, room: /^room: (\S+)/m.exec(text)[1], target: /^reply_to: (\S+)/m.exec(text)[1],
        write: (to, body) => writeFileSync(reply, `---\nroom: ${/^room: (\S+)/m.exec(text)[1]}\nto: [${to}]\nreply_to: ${/^reply_to: (\S+)/m.exec(text)[1]}\n---\n${body}\n`) });
      if (t.state === "working") t.state = "done";
      this.onChange?.();
    }, 30);
    return { sent: true };
  }
}

const fakeCli = { shows: /model (\S+) \|/g, list: async () => [{ group: "免費", id: "tiny-free", name: "Tiny" }, { group: "付費", id: "lab/big-2", name: "Big 2", note: "很強" }],
  argv: ({ model, session }) => ["go", "-m", model, ...(session ? ["-s", session] : [])], session: (i) => i.session };
const fakeClis = Object.fromEntries(["agy", "claude", "codex", "cline"].map((k) => [k, fakeCli]));
fakeClis.cline = { ...fakeCli, asks: /◆/ };
fakeClis.agy = { ...fakeCli, has: (id) => !id.startsWith("gone") };
fakeClis.relay = { ...fakeCli, named: true, keeps: false, argv: ({ session }) => ["go", ...(session ? [session] : [])], session: () => null };
fakeClis.opencode = { ...fakeCli, keeps: false, session: () => null };

// Temp folders made by the tests are removed when the test process ends.
const made = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), "agents-chat-")); made.push(d); return d; };
process.on("exit", () => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch {} });

export async function boot(agents, { limits = {}, dir = tempDir(), http = 0, tcp = 0, offline, members = real.MEMBERS, browser = null, page: look = {} } = {}) {
  const shelled = [];
  const config = { ...real, MEMBERS: members, BROWSER: browser ?? { connect: async () => false }, PAGE: { ...real.PAGE, ...look }, LAUNCH: { gapMs: 60, retryMs: 40, tries: 3, checkMs: 40 }, CLIS: fakeClis, HTTP_PORT: http, MQTT_PORT: tcp, DATA_DIR: join(dir, "data"), WORKSPACE: join(dir, "ws"), PREVIEW_ROOTS: [join(dir, "ok")], SHELL: (a) => shelled.push(a),
    LIMITS: { ...real.LIMITS, debounceMs: 100, settleMs: 300, silentMs: 100, blockedRetryMs: 200, ...limits } };
  const herdr = new FakeHerdr(agents, offline);
  const logs = [];
  const app = await createApp({ config, herdr, tickMs: 50, log: (s) => logs.push(s) });
  return { app, herdr, config, dir, logs, shelled, base: `http://127.0.0.1:${app.port}` };
}

export async function page(base, { origin = base, user = "owner", token } = {}) {
  const b = await (await fetch(`${base}/api/bootstrap`)).json();
  const c = mqtt.connect(`${base.replace("http", "ws")}/mqtt`, { username: user, password: token ?? b.token, reconnectPeriod: 0, connectTimeout: 4000, wsOptions: { origin } });
  await new Promise((ok, bad) => { c.once("connect", ok); c.once("error", bad); c.once("close", () => bad(new Error("closed"))); });
  await c.subscribeAsync("chat/#");
  const seen = [];
  const waiting = new Map();
  c.on("message", (topic, p) => { let m; try { m = JSON.parse(p); } catch { return; } seen.push({ topic, m }); if (topic === "chat/cmd/result") waiting.get(m?.cid)?.(m); });
  let n = 0;
  const cmd = (x) => new Promise((ok) => { const cid = `c${++n}`; waiting.set(cid, ok); c.publish("chat/cmd", JSON.stringify({ ...x, cid })); });
  return { c, seen, cmd, token: b.token };
}
