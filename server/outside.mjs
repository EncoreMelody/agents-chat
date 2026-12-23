// Conversations that were never in the chat: what a program keeps of its own work, in its own folder. Read only.
// Each reader has list() and find(id). An entry: { id, cwd, title, last } and what the program knows besides:
// tokens (how much it reads again), steps, dirs (more folders than cwd), project (agy).
// isOpen(id): is it open in a terminal right now? Two programs in one conversation would write into each other's lines.
//   Claude Code: ~/.claude/projects/<the folder it ran in>/<id>.jsonl
//   agy, opencode, cline: a small database each
import { existsSync } from "node:fs";
import { mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

export const inDb = async (path, sql, ...args) => { // read only: these files belong to the programs
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
};
// Words for the list from the first thing that was said, without what Herdr and cline put around it.
const words = (s) => (s ?? "").replace(/<\/?(?:hc|user_input)\b[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || null;

const alive = (pid) => { if (!Number.isInteger(pid) || pid < 1) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } }; // 0 only asks

const HEAD = 256 << 10, TAIL = 512 << 10; // these files get tens of MB big: the folder stands at the start, title and size at the end
const ROBOT = /^sdk/;                     // "claude -p" and programs built on it: nobody talked there
export const folderName = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, "-"); // how Claude Code calls the folder of a project

async function part(path, from, length) {
  const f = await open(path, "r");
  try { const b = Buffer.alloc(length); const { bytesRead } = await f.read(b, 0, length, from); return b.subarray(0, bytesRead).toString("utf8"); } finally { await f.close(); }
}

// lines -> { cwd, title, tokens, robot }
export function facts(text, folder) {
  let cwd = null, first = null, title = null, given = null, tokens = null, robot = false;
  for (const l of text.split("\n")) {
    let d;
    try { d = JSON.parse(l); } catch { continue; } // cut off by our own reading, or still being written
    if (typeof d?.cwd === "string") { first ??= d.cwd; if (!cwd && folderName(d.cwd) === folder) cwd = d.cwd; } // it may "cd" on the way
    if (d?.type === "ai-title") title = d.aiTitle ?? title;
    if (d?.type === "custom-title") given = d.customTitle ?? given;
    if (ROBOT.test(d?.entrypoint ?? "")) robot = true;
    const u = d?.type === "assistant" && !d.isSidechain ? d.message?.usage : null;
    const n = u ? (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) : 0;
    if (n) tokens = n;
  }
  return { cwd: cwd ?? first, title: given ?? title, tokens, robot };
}

// Typed by the owner, or the last words of a turn. Not: tools, thinking, what it says on the way, and what came from the chat itself.
const FROM_CHAT = /agents-chat bridge: new chat messages/;
const clean = (s) => s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
export function turns(text, { skip = false } = {}) {
  const said = [];
  const typed = (d, body, queued) => {
    if (FROM_CHAT.test(body)) { skip = true; return; }
    if (d.origin?.kind !== "human") { if (!queued) skip = false; return; } // news of its own work: no words of the owner, but the answer counts
    const b = clean(body);
    if (/^<hc /.test(b)) { skip = true; return; } // another terminal wrote this
    skip = false;
    if (b && !/^<(?:command-|local-command|bash-)/.test(b)) said.push({ from: "owner", body: b });
  };
  for (const l of text.split("\n")) {
    let d;
    try { d = JSON.parse(l); } catch { continue; }
    if (d.isSidechain || d.isMeta || d.isCompactSummary) continue;
    const c = d.message?.content;
    if (d.type === "user") {
      const words = typeof c === "string" ? c : Array.isArray(c) && !c.some((x) => x.type === "tool_result") ? c.filter((x) => x.type === "text").map((x) => x.text).join("\n") : null;
      if (words) typed(d, words, false);
    } else if (d.type === "attachment" && d.attachment?.type === "queued_command" && typeof d.attachment.prompt === "string") typed(d.attachment, d.attachment.prompt, true); // typed while it was working
    else if (d.type === "assistant" && !skip && d.message?.stop_reason === "end_turn") for (const x of c ?? []) if (x.type === "text" && x.text.trim()) said.push({ from: "agent", body: x.text.trim() });
  }
  return { said, state: { skip } };
}

export class ClaudeTalks {
  constructor(root = join(homedir(), ".claude", "projects"), running = join(homedir(), ".claude", "sessions")) { this.root = root; this.running = running; this.kept = new Map(); }
  // Every running Claude Code has a file <pid>.json that names its conversation. (The .key files beside them are not ours to read.)
  async isOpen(id) { return (await this.pid(id)) !== null; }
  async pid(id) {
    if (!existsSync(this.running)) return null;
    for (const f of await readdir(this.running)) {
      if (!/^\d+\.json$/.test(f)) continue;
      try { const d = JSON.parse(await readFile(join(this.running, f), "utf8")); if (d.sessionId === id && alive(d.pid)) return d.pid; } catch { /* it ended just now */ }
    }
    return null;
  }
  // Which conversation is in this program now? After /clear it is another one.
  async current(pid) { try { return JSON.parse(await readFile(join(this.running, `${Number(pid)}.json`), "utf8")).sessionId ?? null; } catch { return null; } }
  // What was typed in the terminal and answered there since "from" (a place in the file), for the room. No from: only where it ends now.
  // state.skip: the turn that is running came from the chat, its answer is there already.
  async since(id, from, state = {}) {
    const path = await this.path(id);
    if (!path) return { at: from ?? 0, said: [], state };
    const { size } = await stat(path);
    if (from == null || from > size) return { at: size, said: [], state };
    if (from === size) return { at: from, said: [], state };
    const f = await open(path, "r"), b = Buffer.alloc(Math.min(size - from, 4 << 20));
    let n;
    try { n = (await f.read(b, 0, b.length, from)).bytesRead; } finally { await f.close(); }
    const end = b.subarray(0, n).lastIndexOf(10) + 1; // whole lines only
    if (!end) return { at: n === 4 << 20 ? from + n : from, said: [], state }; // one line of more than 4 MB is a picture
    return { at: from + end, ...turns(b.subarray(0, end).toString("utf8"), state) };
  }
  async path(id) {
    if (!/^[0-9a-f-]{36}$/.test(id ?? "") || !existsSync(this.root)) return null;
    for (const d of await readdir(this.root, { withFileTypes: true })) if (d.isDirectory() && existsSync(join(this.root, d.name, `${id}.jsonl`))) return join(this.root, d.name, `${id}.jsonl`);
    return null;
  }
  async look(folder, file) {
    const path = join(this.root, folder, file), s = await stat(path);
    const old = this.kept.get(path);
    if (old?.size === s.size && old.at === s.mtimeMs) return old.v;
    const text = s.size <= HEAD + TAIL ? await part(path, 0, s.size) : `${await part(path, 0, HEAD)}\n${await part(path, s.size - TAIL, TAIL)}`;
    const v = { id: basename(file, ".jsonl"), last: new Date(s.mtimeMs).toISOString(), ...facts(text, folder) };
    this.kept.set(path, { size: s.size, at: s.mtimeMs, v });
    return v;
  }
  async list() {
    if (!existsSync(this.root)) return [];
    const all = [];
    for (const d of await readdir(this.root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      for (const f of await readdir(join(this.root, d.name))) if (f.endsWith(".jsonl")) all.push(this.look(d.name, f).catch(() => null)); // gone in the meantime
    }
    return (await Promise.all(all)).filter((e) => e?.cwd && !e.robot).sort((a, b) => b.last.localeCompare(a.last));
  }
  async find(id) {
    if (!/^[0-9a-f-]{36}$/.test(id ?? "") || !existsSync(this.root)) return null;
    for (const d of await readdir(this.root, { withFileTypes: true })) if (d.isDirectory() && existsSync(join(this.root, d.name, `${id}.jsonl`))) return this.look(d.name, `${id}.jsonl`);
    return null;
  }
}

class DbTalks {
  constructor(path) { this.path = path; }
  async list() { return existsSync(this.path) ? (await inDb(this.path, this.all)).map((r) => this.entry(r)).filter((e) => e?.cwd).sort((a, b) => b.last.localeCompare(a.last)) : []; }
  async find(id) { const [r] = /^\w[\w-]{5,79}$/.test(id ?? "") && existsSync(this.path) ? await inDb(this.path, this.one, id) : []; return r ? this.entry(r) : null; }
}

const folderOf = (uri) => { try { return fileURLToPath(uri); } catch { return null; } };
export class AgyTalks extends DbTalks {
  constructor(root = join(homedir(), ".gemini", "antigravity-cli")) { super(join(root, "conversation_summaries.db")); this.presence = join(root, "presence"); }
  // agy holds a lock on this file as long as the conversation is open, so reading it fails.
  async isOpen(id) {
    const path = join(this.presence, `${basename(id)}.lock`);
    if (!existsSync(path)) return false;
    let f;
    try { f = await open(path, "r"); await f.read(Buffer.alloc(1), 0, 1, 0); return false; } catch (e) { return e.code === "EBUSY"; } finally { await f?.close(); }
  }
  get cols() { return "select conversation_id id, title, preview, step_count steps, last_modified_time at, workspace_uris uris, project_id project from conversation_summaries"; }
  // Without a title and with one answer: a task that a script gave it ("agy -p"), nobody talked there.
  get all() { return `${this.cols} where parent_conversation_id = '' and (title <> '' or step_count > 2)`; }
  get one() { return `${this.cols} where conversation_id = ?`; }
  entry(r) {
    let dirs = [];
    try { dirs = JSON.parse(r.uris).map(folderOf).filter(Boolean); } catch { /* it had no folder */ }
    return { id: r.id, title: r.title || words(r.preview), cwd: dirs[0] ?? null, dirs: dirs.slice(1), project: r.project && r.project !== "default-cli-project" ? r.project : null, steps: r.steps, last: new Date(r.at.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1")).toISOString() };
  }
}

export class OpencodeTalks extends DbTalks {
  constructor(path = join(homedir(), ".local", "share", "opencode", "opencode.db")) { super(path); }
  async isOpen() { return false; } // all its windows talk to one server, which keeps the order
  get cols() { return "select id, title, directory, time_updated at from session_v2"; }
  get all() { return `${this.cols} where parent_id is null and time_archived is null`; }
  get one() { return `${this.cols} where id = ?`; }
  entry(r) { return { id: r.id, title: r.title || null, cwd: r.directory, last: new Date(r.at).toISOString() }; }
}

export class ClineTalks extends DbTalks {
  constructor(root = join(homedir(), ".cline", "data")) { super(join(root, "db", "sessions.db")); this.files = join(root, "sessions"); }
  get cols() { return "select session_id id, cwd, prompt, metadata_json meta, updated_at at from sessions"; }
  get all() { return `${this.cols} where is_subagent = 0`; }
  get one() { return `${this.cols} where session_id = ?`; }
  entry(r) {
    let title = null;
    try { title = JSON.parse(r.meta)?.title; } catch { /* it has none */ }
    return existsSync(join(this.files, r.id, `${r.id}.messages.json`)) ? { id: r.id, title: words(title) ?? words(r.prompt), cwd: r.cwd, last: new Date(r.at).toISOString() } : null;
  }
  // Its windows share one server too; only an answer that is being written must not be disturbed.
  async isOpen(id) { const [r] = existsSync(this.path) ? await inDb(this.path, "select pid, status from sessions where session_id = ?", id) : []; return r?.status === "running" && alive(r.pid); }
  // Its database gets the line of a copy only when cline opens it.
  async has(id) { return /^\d+_\w+$/.test(id) && existsSync(join(this.files, id, `${id}.messages.json`)); }
  // cline can copy a conversation only from inside its own window. It is two small files, named after its number.
  async copy(id) {
    if (!await this.has(id)) throw new Error("找不到它的存檔");
    const to = `${Date.now()}_${Math.random().toString(36).slice(2, 7).padEnd(5, "0")}`, dir = join(this.files, to);
    await mkdir(dir);
    try {
      for (const f of [`${id}.json`, `${id}.messages.json`]) {
        const text = (await readFile(join(this.files, id, f), "utf8")).replaceAll(id, to);
        JSON.parse(text); // half written: better no copy than a broken one
        await writeFile(join(dir, f.replace(id, to)), text);
      }
    } catch (e) { await rm(dir, { recursive: true, force: true }); throw e; }
    return to;
  }
}
