import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { choose, readDialog, screenMark } from "../server/dialog.mjs";
import { gloss } from "../web/src/words.js";
import { boot, page, until, sleep } from "./fake.mjs";
const shot = (n) => readFileSync(join(import.meta.dirname, "screens", `${n}.txt`), "utf8");

test("真的 Claude 和 codex 畫面讀得出問題和選項", () => {
  const c = readDialog(shot("claude"));
  assert.deepEqual(c.options.map((o) => [o.n, o.label, o.current]), [[1, "Yes", true], [2, "Yes, and switch to auto mode · auto mode handles these prompts for you", false], [3, "No", false]]);
  assert.match(c.ask, /^ Bash command/); assert.match(c.ask, /confirm-test-claude\.txt/); assert.doesNotMatch(c.ask, /主人直接交辦/);
  const x = readDialog(shot("codex"));
  assert.equal(x.options.length, 3); assert.equal(x.options[0].label, "Yes, proceed (y)"); assert.equal(x.options[0].current, true);
  assert.match(x.ask, /^\s*Would you like to run/);
  assert.match(x.ask, /echo codex > D:\\Documents\\confirm-test-codex\.txt/);
  assert.deepEqual([...c.options, ...x.options].map((o) => gloss(o.label)), ["可以，只有這次", "可以，並切換成自動模式（以後大多不再問）", "不可以", "可以，只有這次", "可以，以後同類的不再問", "不可以"]);
});

test("代理寫的清單不會被當成詢問；折行的選項接得起來", () => {
  assert.equal(readDialog("步驟：\n1. Yes\n2. No\n" + "接著是別的內容\n".repeat(8)), null);
  assert.equal(readDialog("只有一項\n 1. Yes"), null);
  assert.equal(readDialog(""), null);
  const d = readDialog("? ok\n› 1. Yes, and don't ask again for commands that\n     start with `x`\n  2. No\n\n  Press enter");
  assert.equal(d.options[0].label, "Yes, and don't ask again for commands that start with `x`");
  assert.equal(screenMark("⠋ 等 12s Yes"), screenMark("⠙ 等 13s Yes")); assert.notEqual(screenMark("a"), screenMark("b"));
});

test("選之前核對：問題換了就不按", async () => {
  const pressed = [];
  let at = 0, cmd = "ls";
  const read = async () => `run ${cmd}?\n` + ["Yes", "Always", "No"].map((o, i) => `${i === at ? "❯" : " "} ${i + 1}. ${o}`).join("\n");
  const press = async (k) => { pressed.push(k); if (k === "down") at++; };
  const { seen } = readDialog(await read());
  assert.equal(await choose({ n: 3, seen, read, press, pause: async () => {} }), "No");
  assert.deepEqual(pressed, ["down", "down", "enter"]);
  at = 0; pressed.length = 0; cmd = "rm -rf";
  await assert.rejects(choose({ n: 1, seen, read, press }), /換了/);
  cmd = "ls"; // changes while the cursor moves
  await assert.rejects(choose({ n: 2, seen, read, press: async (k) => { await press(k); cmd = "rm"; }, pause: async () => {} }), /換了/);
  assert.ok(!pressed.includes("enter"));
  at = 0; cmd = "ls"; // the cursor does not move
  await assert.rejects(choose({ n: 2, seen, read, press: async () => {}, pause: async () => {} }), /沒有按 Enter/);
});

test("從網頁回答，代理接著做；沒在問就不按", async (t) => {
  const x = await boot({ claude: async ({ write }) => { x.herdr.ask("claude", [" Bash command", " │ node -v", " Do you want to proceed?"], ["Yes", "Yes, and don't ask again", "No"], (n) => { write("", `選了 ${n}`); setTimeout(() => { x.herdr.terminals.claude.state = "done"; }, 100); }); } });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const post = async (path, v, token = p.token) => { const r = await fetch(x.base + path, { method: "POST", headers: { "x-chat-token": token }, body: JSON.stringify(v) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  assert.equal((await post("/api/ask", { name: "claude" })).asking, false);
  assert.match((await post("/api/answer", { name: "claude", key: "enter" })).error, /沒有在問/);
  const { room } = await p.cmd({ do: "room.create", title: "問", members: ["claude"] });
  await p.cmd({ do: "say", room, to: ["claude"], text: "跑一下" });
  const q = await until(async () => { const r = await post("/api/ask", { name: "claude" }); return r.asking && r; });
  assert.equal(q.options.length, 3);
  assert.equal((await post("/api/answer", { name: "claude", n: 3, seen: q.seen }, "wrong")).status, 403);
  assert.match((await post("/api/answer", { name: "claude", n: 3, seen: "old" })).error, /換了/);
  assert.match((await post("/api/answer", { name: "claude", key: "ctrl+c", mark: q.mark })).error, /不能按/);
  assert.match((await post("/api/answer", { name: "claude", key: "enter", mark: "old" })).error, /換了/);
  assert.match((await post("/api/answer", { name: "constructor", n: 1 })).error, /沒有這位/);
  assert.equal(x.herdr.pressed, undefined);
  assert.equal((await post("/api/answer", { name: "claude", n: 3, seen: q.seen })).ok, true);
  assert.deepEqual(x.herdr.pressed, ["claude:down", "claude:down", "claude:enter"]);
  const all = await until(() => { const m = x.app.store.messages(room); return m.some((y) => /選了 3/.test(y.body)) && m; });
  assert.ok(all.some((m) => m.from === "system" && /主人在 claude 的詢問選了「No」：.*node -v/.test(m.body)));
  await sleep(50);
});

test("終端裡有打到一半的字：訊息留著，清掉後自動送，只提醒一次", async (t) => {
  const x = await boot({ codex: async ({ write }) => write("", "收到了") });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "半句", members: ["codex"] });
  x.herdr.draft = "codex";
  await p.cmd({ do: "say", room, to: ["codex"], text: "在嗎" });
  await until(() => x.herdr.draftTries >= 2);
  assert.equal(x.herdr.sent.length, 0);
  assert.equal(x.app.store.messages(room).filter((m) => /打到一半/.test(m.body)).length, 1);
  x.herdr.draft = null;
  await until(() => x.app.store.messages(room).some((m) => m.body === "收到了"));
  assert.equal(x.herdr.sent.length, 1);
});
