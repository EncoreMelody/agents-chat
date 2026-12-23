const plain = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// "@name" in the owner's text decides who is woken. Same rule for the picker and for typed text.
export function findMentions(text, agents) {
  const names = ["all", ...agents.map((a) => a.name)];
  const byLabel = Object.fromEntries(agents.map((a) => [a.label.toLowerCase(), a.name]));
  const out = [];
  // A Chinese name has no end of its own ("@小幫手你好"), so those are looked for by name.
  const chinese = agents.map((a) => a.label).filter((l) => /^[^\x00-\x7f]/.test(l)).sort((a, b) => b.length - a.length).map(plain); // "小幫手-2" before "小幫手"
  // Not after a letter, digit or dot: an e-mail address is not a mention. A name does not end in "-": "@agy->" is agy.
  for (const m of text.matchAll(new RegExp(`(^|[^A-Za-z0-9._-])@(${[...chinese, "[A-Za-z](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?"].join("|")})`, "g"))) {
    const word = m[2].toLowerCase();
    const name = names.includes(word) ? word : byLabel[word];
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

// Another name in its place, or none. "@agy" is not the start of "@agy-2".
export function changeMention(text, a, to = null) {
  return text.replace(new RegExp(`(^|[^A-Za-z0-9._-])@(?:${plain(a.name)}|${plain(a.label)})(?!-?[A-Za-z0-9_])${to ? "" : " ?"}`, "gi"), (_, before) => (to ? `${before}@${to}` : before));
}

// What the page writes after "@": the name the owner uses.
export const nameOf = (a) => (/[^\x00-\x7f]/.test(a.label) ? a.label : a.name);

// The "@xx" being typed at the caret, or null.
export function openMention(text, caret) {
  const m = /(^|[^A-Za-z0-9._-])@([A-Za-z0-9_\u4e00-\u9fff-]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2].length - 1, word: m[2].toLowerCase() } : null;
}
