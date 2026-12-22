// The only file that talks to Herdr. "hc ls" is the truth; "hc events" only says when to look again.
import { spawn, execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createInterface } from "node:readline";

const run = (cmd, args, timeout = 30000) => new Promise((resolve, reject) => {
  execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 32 << 20 }, (err, stdout, stderr) => {
    if (err) { err.stdout = String(stdout); err.stderr = String(stderr); reject(err); } else resolve(String(stdout));
  });
});

// After a reboot Herdr brings a terminal back under its old name, but with an empty shell in it (or an agent
// that somebody started in that shell, without our options). Our own terminals run the program itself.
export const isShell = (argv = []) => /(^|[\\/])(pwsh|powershell)(\.exe)?$/i.test(argv[0] ?? "") && !argv.some((a) => /^-f(ile)?$/i.test(a));

export class Herdr {
  constructor({ hc, spawnCheck, space = async () => null, prefix = "chat-", onChange, log = () => {}, exec = run, nudgeMs = 2500, sendMs = 30000 }) {
    Object.assign(this, { hc, spawnCheck, space, prefix, onChange, log, exec, nudgeMs, sendMs });
    this.readyAt = {}; // address -> when it first reported a state
    this.terminals = {}; // member -> { address, state, kind, turn, ... }
    this.revived = {}; // member -> { name, address, state }: left over from before a reboot, nothing may be typed there
    this.shell = {}; // address -> does it run a shell instead of our program?
    this.reachable = false;
  }

  start() {
    this.stopped = false;
    this.follow();
    this.poll = setInterval(() => this.refresh(), 5000);
    return this.refresh();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.poll);
    clearTimeout(this.soon);
    this.events?.kill();
  }

  follow() {
    if (this.stopped) return;
    const p = (this.events = spawn(this.hc, ["events", "--json"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
    createInterface({ input: p.stdout }).on("line", () => {
      this.soon ??= setTimeout(() => { this.soon = null; this.refresh(); }, 150);
    });
    p.on("error", (e) => this.log(`hc events: ${e.message}`));
    p.on("close", () => { if (!this.stopped) setTimeout(() => this.follow(), 3000); });
  }

  async refresh() {
    if (this.refreshing) { this.again = true; return; }
    this.refreshing = true;
    try {
      const { terminals = [] } = JSON.parse(await this.exec(this.hc, ["ls"]));
      const next = {}, revived = {};
      for (const t of terminals) {
        if (!t.name?.startsWith(this.prefix) || t.address.includes("/") || t.state !== "live") continue;
        // "hc ls" gives the word itself; "hc get" gives { state, kind, ... }.
        const state = (typeof t.status === "string" ? t.status : t.status?.state) ?? "unknown";
        const member = t.name.slice(this.prefix.length);
        try { this.shell[t.address] ??= isShell(JSON.parse(await this.exec(this.hc, ["get", t.address])).argv); } catch { continue; } // it ended just now
        if (this.shell[t.address]) { revived[member] = { name: t.name, address: t.address, state }; continue; }
        if (state !== "unknown") this.readyAt[t.address] ??= Date.now();
        next[member] = {
          name: t.name, address: t.address, pid: t.pid, turn: t.turn ?? 0, state, ready: this.readyAt[t.address],
          kind: t.kind ?? t.status?.kind ?? null, created: t.created_ms ?? this.firstSeen(t.address),
        };
      }
      this.terminals = next;
      this.revived = revived;
      this.reachable = true;
    } catch (e) {
      this.reachable = false;
      this.log(`hc ls: ${e.message.split("\n")[0]}`);
    } finally {
      this.refreshing = false;
    }
    this.onChange?.(this.terminals);
    if (this.again) { this.again = false; await this.refresh(); }
  }

  firstSeen(address) {
    this.seen ??= {};
    return (this.seen[address] ??= Date.now());
  }

  /** marker: a word that is only in this text, to find it again on the screen. */
  async send(member, text, marker) {
    const t = this.terminals[member];
    if (!t) throw new Error("終端不在線");
    // No --force: a terminal waiting for a permission must never get our text as its answer.
    const sent = JSON.parse(await this.exec(this.hc, ["send", "--json", t.name, text], this.sendMs));
    if (marker) await this.nudge(member, t, marker);
    return sent;
  }

  // Some programs (codex) take the Enter that follows a paste as part of the paste: the text stays in
  // the input box. Press Enter once more, but only if nothing started and our own text is still there.
  async nudge(member, before, marker) {
    await new Promise((r) => setTimeout(r, this.nudgeMs));
    await this.refresh();
    const t = this.terminals[member];
    if (!t || t.address !== before.address || t.turn > before.turn || (t.state !== "idle" && t.state !== "done")) return false;
    const screen = (await this.exec(this.hc, ["read", t.name])).replace(/\s+/g, "").slice(-4000); // long lines are wrapped
    if (!screen.includes(marker)) return false;
    await this.exec(this.hc, ["keys", t.name, "enter"]);
    this.log(`${member}: the text was still in the input box, pressed Enter again`);
    return true;
  }

  // What the terminal shows, and keys the owner pressed on the page.
  read(member) {
    const t = this.terminals[member];
    if (!t) throw new Error("終端不在線");
    return this.exec(this.hc, ["read", t.name]);
  }
  keys(member, key) {
    const t = this.terminals[member];
    if (!t) throw new Error("終端不在線");
    return this.exec(this.hc, ["keys", t.name, key]);
  }

  async info(member) { return JSON.parse(await this.exec(this.hc, ["get", (this.terminals[member] ?? this.revived[member]).address])); }

  // Only a terminal of this chat: the name comes from our own list, never from outside.
  async close(member) {
    const t = this.terminals[member] ?? this.revived[member];
    if (!t) return;
    await this.exec(this.hc, ["kill", t.address]);
    for (let i = 0; i < 20; i++) {
      await this.refresh();
      if (!this.terminals[member] && !this.revived[member]) { await this.exec(this.hc, ["rm", t.address]).catch(() => {}); return; }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("終端關不掉");
  }

  async launch(member, argv, cwd) {
    await this.refresh();
    if (this.terminals[member]) throw new Error("這位成員已經在線");
    if (["working", "blocked"].includes(this.revived[member]?.state)) throw new Error("它在重開機前的舊終端裡還在忙，等它做完再叫");
    if (this.spawnCheck) try {
      await run("pwsh", ["-NoProfile", "-File", this.spawnCheck, "-List"], 60000);
    } catch (e) {
      const err = new Error(`spawn-check 說現在不能開（退出碼 ${e.code}）：${(e.stdout || e.stderr || e.message).trim().slice(-300)}`);
      err.tryLater = e.code === 4 || e.code === 5; // too many in the last minute, or the disk is busy paging
      throw err;
    }
    await this.close(member); // the empty shell from before the reboot
    mkdirSync(cwd, { recursive: true });
    const id = await this.space();
    if (!id) this.log(`${member}: the Herdr window is closed, so this terminal will not show up in it`);
    const label = id ? ["--label", `herdr.space=${id}`] : [];
    await run(this.hc, ["run", "--bg", "--no-parent", "--name", this.prefix + member, ...label, "--cwd", cwd, "--", ...argv], 60000);
    await this.refresh();
  }
}
