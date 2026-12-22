// Messages: one JSONL file per room, only ever appended. Everything else: state.json, swapped in whole.
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { swap } from "./swap.mjs";

export class Store {
  constructor(dir) {
    this.dir = dir;
    mkdirSync(join(dir, "rooms"), { recursive: true });
    this.cache = new Map();
  }
  file(room) {
    if (!/^[a-z0-9-]{1,40}$/.test(room)) throw new Error("bad room id");
    return join(this.dir, "rooms", `${room}.jsonl`);
  }
  loadState() {
    const p = join(this.dir, "state.json");
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
  }
  saveState(state) {
    const p = join(this.dir, "state.json");
    writeFileSync(`${p}.tmp`, JSON.stringify(state, null, 1));
    swap(`${p}.tmp`, p);
  }
  messages(room) {
    if (!this.cache.has(room)) {
      const p = this.file(room);
      const rows = [];
      if (existsSync(p)) {
        for (const line of readFileSync(p, "utf8").split("\n")) {
          if (!line) continue;
          try { rows.push(JSON.parse(line)); } catch { /* a line cut off by a crash */ }
        }
      }
      this.cache.set(room, rows);
    }
    return this.cache.get(room);
  }
  append(msg) {
    const list = this.messages(msg.room);
    appendFileSync(this.file(msg.room), `${JSON.stringify(msg)}\n`);
    list.push(msg);
  }
}
