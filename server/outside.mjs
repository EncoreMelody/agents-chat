// Conversations that were never in the chat: what a program keeps of its own work, in its own folder. Read only.
// So far Claude Code: ~/.claude/projects/<the folder it ran in>/<id>.jsonl
import { existsSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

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

export class ClaudeTalks {
  constructor(root = join(homedir(), ".claude", "projects")) { this.root = root; this.kept = new Map(); }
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
