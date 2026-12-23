// Character cards: how each agent should sound in the chat. The owner edits them on the page;
// they travel in every wake-up file, so a change counts from the next message on.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { swap } from "./swap.mjs";

export const LIMIT = { title: 12, card: 5000, common: 1500 };

export class Personas {
  // say(length) = the words for that length
  // parent(name) = the agent whose card counts until this one has its own
  constructor({ path, names, lengths, start, say, parent = () => null }) {
    Object.assign(this, { path, names, lengths, start, say, parent });
    const saved = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    this.common = saved.common ?? "";
    this.members = saved.members ?? {}; // cards of agents that left config.mjs are kept
  }

  get(name) {
    const m = { title: "", card: "", model: "", ...this.members[this.parent(name)], ...this.members[name] };
    if (!this.lengths.includes(m.length)) m.length = this.start;
    return m;
  }

  save({ name, title, length, card, common }) {
    const clean = (v, what, max) => {
      if (typeof v !== "string") throw new Error(`${what}的格式不對`);
      const s = v.replaceAll("\r\n", "\n").trim();
      if (s.length > max) throw new Error(`${what}太長（${s.length} 字，上限 ${max} 字）`);
      return s;
    };
    const next = { common: this.common, members: { ...this.members } };
    if (common !== undefined) next.common = clean(common, "共用指示", LIMIT.common);
    if (name !== undefined) {
      if (typeof name !== "string" || !this.names.includes(name)) throw new Error("沒有這位成員");
      if (!this.lengths.includes(length)) throw new Error("沒有這種回覆長度");
      next.members[name] = { ...this.members[name], title: clean(title, "稱號", LIMIT.title).replace(/\s+/g, " "), length, card: clean(card, "角色卡", LIMIT.card) };
    }
    this.write(next);
  }
  setModel(name, model) { this.write({ common: this.common, members: { ...this.members, [name]: { ...this.members[name], model } } }); }
  forget(name) {
    if (!this.members[name]) return;
    const { [name]: _, ...members } = this.members;
    this.write({ common: this.common, members });
  }
  write(next) {
    writeFileSync(`${this.path}.tmp`, JSON.stringify(next, null, 1));
    swap(`${this.path}.tmp`, this.path);
    Object.assign(this, next);
  }

  // {how} in prompts/wake.md: what the owner set for this agent.
  how(name) {
    const m = this.get(name);
    return [
      `Length: ${this.say(m.length)}`,
      ...(this.common ? ["", "For everybody:", this.common] : []),
      ...(m.title || m.card ? ["", `Your character card${m.title ? ` (${m.title})` : ""}:`, ...(m.card ? [m.card] : [])] : []),
    ].join("\n");
  }
}
