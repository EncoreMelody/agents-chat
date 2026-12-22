// Reads the question an agent's terminal is stopped at, from the text on its screen.
import { createHash } from "node:crypto";

const OPTION = /^(\s*(?:[│|]\s*)?)([❯›>▶●◉➤→]?)(\s*)(\d)[.)]\s+(\S.*)$/;
const RULE = /^[\s│|]*[─━═╌╍┄┅-]{12,}[\s│|]*$/;
const hash = (s) => createHash("sha1").update(s).digest("hex").slice(0, 16);

/** { options: [{ n, label, current }], ask, seen } or null when there is no numbered list at the bottom. */
export function readDialog(screen) {
  const lines = screen.replace(/\s+$/, "").split(/\r?\n/).map((l) => l.trimEnd());
  // The list belongs to the question only when it is at the very bottom, with a hint line or two under it.
  let last = -1;
  for (let i = lines.length - 1, text = 0; i >= 0 && text <= 6; i--) {
    if (OPTION.test(lines[i])) { last = i; break; }
    if (lines[i].trim() && !RULE.test(lines[i])) text++;
  }
  if (last < 0) return null;
  const at = [];
  let need = Number(OPTION.exec(lines[last])[4]);
  if (need < 2) return null;
  for (let i = last; i >= 0 && need >= 1 && last - i < 40; i--) {
    const m = OPTION.exec(lines[i]);
    if (m && Number(m[4]) === need) { at.unshift(i); need--; }
  }
  if (need !== 0) return null;
  const options = at.map((i, k) => {
    const m = OPTION.exec(lines[i]);
    const column = m[1].length + m[2].length + m[3].length;
    const label = [m[5]];
    for (let j = i + 1; j < (at[k + 1] ?? lines.length); j++) { // a long option goes on, further to the right
      if (!lines[j].trim() || RULE.test(lines[j]) || /^\s*/.exec(lines[j])[0].length < column + 2) break;
      label.push(lines[j].trim());
    }
    return { n: Number(m[4]), label: label.join(" "), current: Boolean(m[2]) };
  });
  // The question: back to the solid line above it, or the last lines when there is none.
  let from = at[0] - 1;
  for (let text = 0; from >= 0 && text < 24; from--) { if (/^\s*[─━═]{12,}\s*$/.test(lines[from])) break; if (lines[from].trim()) text++; }
  // codex draws no line, but its question always opens with these words
  for (let i = at[0] - 1; i > from; i--) if (/^\s*Would you like\b/.test(lines[i])) { from = i - 1; break; }
  const ask = lines.slice(from + 1, at[0]).filter((l) => l.trim() && !RULE.test(l)).join("\n");
  return { options, ask, seen: hash(JSON.stringify([ask.replace(/\s+/g, " "), options.map((o) => o.label)])) };
}

/** For screens without a list: the same words mean the same screen; spinners and clocks do not count. */
export const screenMark = (screen) => hash(screen.replace(/[^\p{L}]+/gu, " ").trim());
export const KEYS = ["enter", "esc", "up", "down", "left", "right", "tab", "y", "n"];

/** Moves the cursor to the option, looks again, and only then presses Enter. */
export async function choose({ n, seen, read, press, pause = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const look = async () => {
    const d = readDialog(await read());
    if (!d || d.seen !== seen) throw new Error("終端的問題已經換了，沒有按。請看過新的內容再選");
    return d;
  };
  let d = await look();
  if (!d.options.some((o) => o.n === n)) throw new Error("沒有這個選項");
  for (let i = 0; i < 12; i++) {
    const now = d.options.filter((o) => o.current);
    if (now.length !== 1) throw new Error("看不出游標在哪一項，沒有按。請用下面的方向鍵，或到 Herdr 回答");
    if (now[0].n === n) { await press("enter"); return d.options.find((o) => o.n === n).label; }
    await press(now[0].n < n ? "down" : "up");
    await pause(250);
    d = await look();
  }
  throw new Error("游標沒有移到那一項，沒有按 Enter");
}
