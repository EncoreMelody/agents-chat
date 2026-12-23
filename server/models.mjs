// Which model each agent runs on: what its terminal shows, what its program offers, how to start it with another one.
// Vendors rename models all the time, so nothing here is a list of models: the programs are asked.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { forkSession } from "./acp.mjs";
import { AgyTalks, ClaudeTalks, ClineTalks, OpencodeTalks, inDb } from "./outside.mjs";

const run = (cmd, args) => new Promise((ok, bad) => execFile(cmd, args, { windowsHide: true, timeout: 40000, maxBuffer: 32 << 20 }, (e, out) => (e ? bad(new Error(e.killed ? "等太久沒有回應" : e.message.split("\n")[0].slice(0, 200))) : ok(String(out)))));
const shim = (...a) => run("cmd.exe", ["/d", "/c", ...a]); // programs installed by npm are .cmd files; only fixed words and checked ids go in here
// The conversation id, written on the terminal by the hooks of Agent Resume or Revive. An empty one is as good as none.
// Revive first: without its hooks, Agent Resume only guesses the id from the command line once, and /clear makes that guess wrong.
const LABELS = ["revive.session", "resume.session"];
const label = (info) => LABELS.map((k) => info?.labels?.[k]).find(Boolean) ?? null;
const CLINE_LIST = "https://api.cline.bot/api/v1/ai/cline/recommended-models"; // public, no account needed

// shows: finds the model on the screen (last match counts).   list: [{ group, id, name, note }]
// argv: the command line.   session: the conversation to go on with, or null.
// outside: the conversations it had without us, see outside.mjs. Then argv also knows share (a folder it
// needs besides the one it starts in), dirs and project (what else the conversation had).
// copy: makes a copy without opening it and gives its id. Without copy (Claude), argv gets "from": go on with a copy of
// that one, and call it "session".
// has: is that conversation still on the disk? Only for programs that open an empty one instead of complaining.
export const CLIS = {
  agy: {
    shows: /·[ \t]+((?:Gemini|Claude|Orchestrator|GPT)[^·\n]*(?:·[ \t]*\w+)?)[ \t]*$/gm,
    list: async () => (await run(process.env.LOCALAPPDATA + "/agy/bin/agy.exe", ["models"])).split(/\r?\n/).map((l) => l.split("\t")).filter((p) => p.length > 1 && /^[a-z]/.test(p[0]))
      .map(([id, name]) => ({ group: /^claude/.test(id) ? "Claude（額度少，省著用）" : "Gemini", id: id.trim(), name: name.trim() })),
    argv: ({ run: r, args, model, session, share, dirs = [], project }) => [...r, ...(model ? ["--model", model] : []), ...(session ? ["--conversation", session] : []),
      ...(project ? ["--project", project] : []), ...[...dirs, ...(share ? [share] : [])].flatMap((d) => ["--add-dir", d]), ...args],
    app: "antigravity",
    outside: new AgyTalks(),
    // Its copy keeps the memory, but only the folders we name, and not the project: argv gives that one.
    copy: (e, { run: r }) => forkSession({ run: [...r, "acp"], id: e.id, cwd: e.cwd, dirs: e.dirs }),
    session: label, // after a restart it is not there before the first answer
    has: (id) => readdirSync(join(homedir(), ".gemini", "antigravity-cli", "conversations")).some((f) => f.startsWith(`${id}.`)),
  },
  claude: {
    shows: /((?:Opus|Sonnet|Haiku|Fable|Mythos)[ \t]+\d[\w.]*)/gm,
    list: async () => [["opus", "Opus", "能力強，額度用得快"], ["sonnet", "Sonnet", "平常夠用"], ["haiku", "Haiku", "最快最省"], ["fable", "Fable", "最強，額度用得最快"]].map(([id, name, note]) => ({ group: "永遠用該系列的最新版", id, name, note })),
    argv: ({ run: r, args, model, session, from, share }) => [...r, ...(model ? ["--model", model] : []),
      ...(from ? ["--resume", from, "--fork-session", "--session-id", session] : session ? ["--resume", session] : []), ...(share ? ["--add-dir", share] : []), ...args],
    session: label,
    app: "claude-code",
    outside: new ClaudeTalks(),
    has: async (id) => Boolean(await CLIS.claude.outside.find(id)),
  },
  codex: {
    shows: /^[ \t]*(\S[^·\n]*?)[ \t]+·[ \t]+[A-Z]:\\/gm,
    list: async () => JSON.parse(await shim("codex", "debug", "models")).models.filter((m) => m.visibility === "list").map((m) => ({ group: "OpenAI", id: m.slug, name: m.display_name, note: m.description })),
    argv: ({ run: r, args, model, session }) => [...r, ...(session ? ["resume", session] : []), ...(model ? ["-m", model] : []), ...args],
    session: (info, alone) => label(info) ?? (alone ? "--last" : null), // codex looks in the folder: with two of them there, the last one may be the other's
  },
  cline: {
    asks: /^[ \t]*◆/m, // "Do you trust the files in this folder?", with the cursor on Yes, while it reports "idle"
    shows: /^[ \t]*(\S[^\n]*?)[ \t]+[█░▓▒]+[ \t]+\(/gm,
    list: async () => {
      const r = await fetch(CLINE_LIST, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      return [["free", "免費"], ["clinePass", "ClinePass（要訂閱）"], ["recommended", "付費（扣 Cline 點數）"]].flatMap(([k, group]) => (j[k] ?? []).map((m) => ({ group, id: m.id, name: m.name, note: m.description })));
    },
    argv: ({ run: r, args, model, session }) => [...r, ...args, ...(model ? ["-m", model] : []), ...(session ? ["--id", session] : [])],
    app: "cline", // as Herdr calls it
    outside: new ClineTalks(),
    has: (id) => CLIS.cline.outside.has(id),
    copy: (e) => CLIS.cline.outside.copy(e.id),
    // cline keeps its conversations in a small database; ours is the one started in this terminal's folder after it opened
    session: async (info) => {
      const l = await inDb(join(homedir(), ".cline", "data", "db", "sessions.db"),
        "select session_id from sessions where interactive = 1 and replace(lower(cwd), '\\', '/') = ? and started_at >= ? order by started_at limit 2",
        info.cwd.replaceAll("\\", "/").toLowerCase(), new Date(info.created_ms).toISOString());
      return l.length === 1 ? l[0].session_id : null; // two: one may belong to a second cline in this folder, so do not guess
    },
  },
  opencode: {
    // It reports "idle" behind these windows. The news after an update ("ok  enter") swallows what is typed. "Update available"
    // opens with Update already chosen, so our Enter would install it; while it installs, nothing typed arrives.
    asks: /\bok[ \t]+enter[ \t]*$|\bSkip[ \t]+(?:Update|Restart)\b[^\w\n]*$|\b(?:Updating OpenCode|Installing OpenCode [\d.]+)/m,
    shows: /┃[ \t]+(?:Build|Plan)[ \t]+·[ \t]+([^\n]+?)[ \t]*$/gm,
    list: async () => (await shim("opencode", "models")).split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w-]+\/\S+$/.test(l))
      .map((id) => ({ group: id.startsWith("opencode/") ? "OpenCode（免費的名字有 free）" : `${id.split("/")[0]}（用你自己的帳號，可能收費）`, id, name: id.slice(id.indexOf("/") + 1) }))
      .sort((a, b) => b.id.startsWith("opencode/") - a.id.startsWith("opencode/")),
    // It has no start option for the model, only a setting in the folder, and an old conversation keeps its old model.
    keeps: false,
    prepare: ({ model, cwd, share }) => {
      if (share) return; // a folder of the owner: no settings of ours in there
      const p = join(cwd, "opencode.json");
      const c = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : { $schema: "https://opencode.ai/config.json" };
      if (model) c.model = model; else delete c.model;
      writeFileSync(p, `${JSON.stringify(c, null, 2)}\n`);
    },
    argv: ({ run: r, args, session }) => [...r, ...(session ? ["--session", session] : []), ...args],
    session: label,
    app: "opencode",
    outside: new OpencodeTalks(),
    has: async (id) => Boolean(await CLIS.opencode.outside.find(id)),
    copy: async (e) => {
      if (!/^ses_\w+$/.test(e.id)) throw new Error("編號的格式不對");
      return JSON.parse(await shim("opencode", "api", "POST", `/api/session/${e.id}/fork`, "-d", "{}")).data.id;
    },
  },
  // An agent in a container: its model is set there, tools/relay.mjs only shows it. No list = no menu.
  // named: its conversation goes by a name we choose, so a restart goes on with it and a new name is a new conversation.
  relay: { named: true, shows: /^model: (\S[^\n]*)$/gm, keeps: false, argv: ({ run: r, args, session }) => [...r, ...args, ...(session ? [session] : [])], session: () => null },
};

export const NO_MENU = "這位沒有模型選單，要在它自己的設定裡改";

export class Models {
  constructor({ members, clis = CLIS, keepMs = 10 * 60000 }) { Object.assign(this, { members, clis, keepMs, kept: new Map() }); }
  cli(name) { const c = this.members[name].cli; return c && Object.hasOwn(this.clis, c) ? this.clis[c] : null; }

  static check(id) {
    if (typeof id !== "string" || !/^[A-Za-z0-9][\w.:/@+[\]-]{0,120}$/.test(id)) throw new Error("模型名稱的格式不對");
    return id;
  }
  now(name, screen) {
    const cli = this.cli(name);
    return cli ? [...screen.split(/\r?\n/).filter((l) => l.trim()).slice(-30).join("\n").matchAll(cli.shows)].at(-1)?.[1].trim() ?? null : null;
  }
  // Some programs say "idle" while a question is open. Our text and Enter would answer it.
  asks(name, screen) { return Boolean(this.cli(name)?.asks?.test(screen)); }
  async list(name, again) {
    const cli = this.cli(name);
    if (!cli?.list) throw new Error(NO_MENU);
    const key = this.members[name].cli;
    const old = this.kept.get(key);
    if (old && !again && Date.now() - old.at < this.keepMs) return old;
    const list = await cli.list();
    if (!list.length) throw new Error("它沒有列出任何模型");
    const v = { at: Date.now(), list };
    this.kept.set(key, v);
    return v;
  }
  argv(name, { model, session = null, cwd, from = null, share = null, dirs = [], project = null }) {
    const m = this.members[name];
    const cli = this.cli(name);
    if (!cli) return [...m.run, ...(m.args ?? [])];
    cli.prepare?.({ model, cwd, share });
    return cli.argv({ run: m.run, args: m.args ?? [], model, session, from, share, dirs, project });
  }
  // The folder a conversation belongs to, when its program knows. Null: the usual one.
  async home(name, id) {
    try { const e = id ? await this.cli(name)?.outside?.find(id) : null; return e?.cwd && existsSync(e.cwd) ? e : null; } catch { return null; }
  }
  // Is it open in another terminal? When its program does not tell, we do not stand in the way.
  async open(name, id) { try { return Boolean(await this.cli(name)?.outside?.isOpen?.(id)); } catch { return false; } }
  // Does this terminal (from "hc get") have that conversation open?
  async shows(name, id, info) {
    const pid = await this.cli(name).outside.pid?.(id);
    return pid !== undefined ? pid !== null && info.foreground?.pid === pid : (await this.inside(name, info)) === id;
  }
  // Which conversation is in this terminal now? Null when we cannot tell. After /clear or /new it is another one.
  async inside(name, info) {
    const cli = this.cli(name), out = cli?.outside, app = info?.status?.app;
    if (!out || (app && cli.app && app !== cli.app)) return null;
    try { return (await (out.current ? out.current(info.foreground?.pid) : out.inTerminal ? out.inTerminal(info) : this.session(name, info, false))) ?? null; } catch { return null; }
  }
  // The id of a copy that is on the disk already, or null: the program makes it when it starts.
  async copy(name, e) {
    const cli = this.cli(name);
    if (!cli.copy) return null;
    const id = await cli.copy(e, { run: this.members[name].run });
    if (!/^\w[\w.-]{5,79}$/.test(id ?? "") || id === e.id) throw new Error("沒有給副本的編號");
    return id;
  }
  // false only when we are sure: a program that changed its storage must not lock everybody out
  async gone(name, id) {
    try { return (await this.cli(name)?.has?.(id)) === false; } catch { return false; }
  }
  // alone: no second session of this agent was ever opened, so what lies in its folder is its own
  async session(name, info, alone = true) {
    try { const s = await this.cli(name)?.session(info, alone); return s && /^[\w.-]{1,80}$/.test(s) ? s : null; } catch { return null; }
  }
}
