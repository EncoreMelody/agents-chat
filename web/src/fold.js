// The owner's answers to a terminal's questions are written into the room, for looking up later. They
// carry whole commands, so the page keeps answers that follow each other in one line that opens.
const ANSWER = /^主人在 (\S+) 的詢問選了「([\s\S]*?)」：([\s\S]*)$/; // written by /api/answer in server/app.mjs

export function readAnswer(m) {
  const a = m.from === "system" && ANSWER.exec(m.body);
  return a ? { id: m.msg_id, ts: m.ts, who: a[1], choice: a[2], what: a[3] } : null;
}

// -> [{ m }] for a message, [{ answers }] for one or more answers in a row
export function fold(messages) {
  const out = [];
  for (const m of messages) {
    const a = readAnswer(m), last = out.at(-1);
    if (!a) out.push({ m });
    else if (last?.answers) last.answers.push(a);
    else out.push({ answers: [a] });
  }
  return out;
}

// "claude 問了 3 次，你選了 Yes" / "…你選了 Yes 2 次、No 1 次": a No must be seen without opening it.
export function sumUp(answers, nameOf = (n) => n) {
  const count = (list) => [...list.reduce((c, v) => c.set(v, (c.get(v) ?? 0) + 1), new Map())];
  const short = (s) => (s.length > 24 ? `${s.slice(0, 24)}…` : s);
  const choices = count(answers.map((a) => short(a.choice)));
  return `${count(answers.map((a) => nameOf(a.who))).map(([n]) => n).join("、")} 問了 ${answers.length} 次，你選了 ${choices.map(([c, n]) => (choices.length > 1 ? `${c} ${n} 次` : c)).join("、")}`;
}
