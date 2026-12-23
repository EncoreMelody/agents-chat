// Agents speak by writing a file: outbox/<name>/<anything>.md. The folder decides who is speaking.
import { readdirSync, lstatSync, readFileSync, mkdirSync, unlinkSync } from "node:fs";
import { swap } from "./swap.mjs";
import { join } from "node:path";

const MAX_BYTES = 64 * 1024;

export function parsePost(raw) {
  const text = raw.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  const m = /^\s*---\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text);
  if (!m) return { head: {}, to: [], body: text.trim() };
  const head = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z_]+)\s*:\s*(.*)$/.exec(line.trim());
    if (kv) head[kv[1].toLowerCase()] = kv[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  const to = (head.to ?? "").replace(/^\[|\]$/g, "").split(",")
    .map((s) => s.trim().replace(/^["'@]+|["']+$/g, "").toLowerCase()).filter((s) => s && s !== "none" && s !== "null");
  return { head, to, body: m[2].trim() };
}

export class Outbox {
  constructor(root, names, { settleMs = 1000 } = {}) {
    this.root = root;
    this.names = names;
    this.settleMs = settleMs;
    this.seen = new Map(); // path -> { size, mtime, since }
    for (const n of names) this.open(n);
  }
  open(name) { for (const d of ["sent", "rejected"]) mkdirSync(join(this.root, name, d), { recursive: true }); }
  // A name that is used again: what an earlier one with this name left behind was not said by the new one.
  clear(name) {
    this.open(name);
    for (const file of readdirSync(join(this.root, name))) if (/\.md$/i.test(file)) this.done({ name, file, path: join(this.root, name, file) }, "rejected");
  }

  // Files that stopped changing for settleMs. An empty file is still being written.
  scan(now = Date.now()) {
    const ready = [];
    for (const name of this.names) {
      for (const file of readdirSync(join(this.root, name))) {
        if (!/\.md$/i.test(file)) continue;
        const path = join(this.root, name, file);
        let st;
        try { st = lstatSync(path); } catch { continue; }
        if (!st.isFile() || st.size === 0) continue;
        const old = this.seen.get(path);
        if (!old || old.size !== st.size || old.mtime !== st.mtimeMs) {
          this.seen.set(path, { size: st.size, mtime: st.mtimeMs, since: now });
          continue;
        }
        if (now - old.since < this.settleMs) continue;
        ready.push({ name, file, path, size: st.size });
      }
    }
    return ready;
  }

  read(item) {
    if (item.size > MAX_BYTES) throw new Error(`發言檔太大（${item.size} bytes，上限 ${MAX_BYTES}）`);
    const text = readFileSync(item.path, "utf8");
    if (text.includes("\uFFFD")) throw new Error("發言檔不是 UTF-8");
    return parsePost(text);
  }

  // Some agents look for the file they wrote, do not find it (we moved it) and write it again.
  isRepeat(item) {
    const sent = join(this.root, item.name, "sent");
    const text = readFileSync(item.path, "utf8").trim();
    return readdirSync(sent).some((f) => f.endsWith(`-${item.file}`) && readFileSync(join(sent, f), "utf8").trim() === text);
  }

  drop(item) {
    unlinkSync(item.path);
    this.seen.delete(item.path);
  }

  done(item, folder = "sent") {
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 17);
    swap(item.path, join(this.root, item.name, folder, `${stamp}-${item.file}`));
    this.seen.delete(item.path);
  }
}
