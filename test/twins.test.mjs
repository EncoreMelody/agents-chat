import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boot, page, until, sleep } from "./fake.mjs";
import { addTwin, family, nextName, twinOf } from "../server/twins.mjs";
import { CLIS } from "../server/models.mjs";

const quiet = async () => {};
const msgs = (x, room) => x.app.store.messages(room);
const agent = (p, n) => p.seen.filter((s) => s.topic === `chat/agents/${n}/status`).at(-1)?.m;
const ready = (x, p, n) => until(() => x.herdr.terminals[n] && agent(p, n) && !agent(p, n).launching);

test("取名和排序：用最小的空號，跳過設定檔已有的，排在本尊後面", () => {
  const m = { agy: { label: "agy" }, "agy-2": { label: "另一位" }, claude: { label: "Claude", args: ["--add-dir", "D:/ws/outbox/claude", "--x"] } };
  const names = Object.keys(m);
  assert.equal(nextName(m, "agy"), "agy-3");
  addTwin(m, names, "agy", "agy-3"); addTwin(m, names, "agy", "agy-4");
  assert.deepEqual(names, ["agy", "agy-3", "agy-4", "agy-2", "claude"]);
  assert.deepEqual(family(m, "agy-3"), ["agy", "agy-3", "agy-4"]);
  delete m["agy-3"];
  assert.equal(nextName(m, "agy"), "agy-3");
  const c = twinOf(m, "claude", "claude-2");
  assert.deepEqual([c.label, c.of, c.args], ["Claude-2", "claude", ["--add-dir", "D:/ws/outbox/claude-2", "--x"]]);
  assert.equal(m.claude.args[1], "D:/ws/outbox/claude");
});

test("多開一位：本尊在忙，第二件工作由 agy-2 同時做，各自交卷", async (t) => {
  let open = 0, most = 0;
  const work = (who) => async ({ text, write }) => {
    most = Math.max(most, ++open); await until(() => most === 2); open--; // each waits for the other: only possible when both are at work
    const id = /ADDRESSED TO YOU>[\s\S]*?tasks\/(t-[a-z0-9-]+)/.exec(text)[1]; // the other one's job is in the text too
    writeFileSync(join(x.dir, "ws", "tasks", id, "RESULT.md"), `${who} 做完\nSTATUS: done\n`); write("", `${who} 交了`);
  };
  const x = await boot({ agy: work("agy"), "agy-2": work("agy-2") }, { offline: ["agy-2"] });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "兩件事", members: ["agy"] });
  const r = await p.cmd({ do: "member.add", of: "agy", room });
  assert.deepEqual([r.ok, r.name, r.starting], [true, "agy-2", ["agy-2"]]);
  assert.deepEqual(x.app.router.rooms[room].members, ["agy", "agy-2"]);
  await ready(x, p, "agy-2");
  await p.cmd({ do: "task", room, to: "agy", title: "甲", text: "做甲" });
  await p.cmd({ do: "task", room, to: "agy-2", title: "乙", text: "做乙" });
  await until(() => Object.values(x.app.tasks).every((k) => k.state === "done"));
  assert.equal(most, 2);
  assert.deepEqual(msgs(x, room).filter((m) => m.type === "result").map((m) => m.from).sort(), ["agy", "agy-2"]);
  const a = agent(p, "agy-2");
  assert.deepEqual([a.of, a.label, a.color, a.icon], ["agy", "agy-2", agent(p, "agy").color, agent(p, "agy").icon]);
  const { bridge } = await (await fetch(`${x.base}/api/bootstrap`)).json();
  assert.deepEqual(bridge.order.slice(0, 2), ["agy", "agy-2"]);
  const inbox = /Read (\S+)/.exec(x.herdr.sent.find((s) => s.n === "agy-2").line)[1];
  assert.match(readFileSync(inbox, "utf8"), /agy-2 \(another session of agy, with its own memory\)/);
});

test("上限、容器代理、機密房間：說清楚為什麼不行，什麼都不留下", async (t) => {
  const x = await boot({ agy: quiet, cline: quiet, hermes: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  for (let i = 0; i < x.config.MAX_SAME - 1; i++) assert.ok((await p.cmd({ do: "member.add", of: i ? "agy-2" : "agy" })).ok);
  assert.match((await p.cmd({ do: "member.add", of: "agy" })).error, /不能再開/);
  assert.match((await p.cmd({ do: "member.add", of: "hermes" })).error, /容器/);
  assert.match((await p.cmd({ do: "member.add", of: "nobody" })).error, /沒有這位成員/);
  const { room } = await p.cmd({ do: "room.create", title: "密", members: ["agy"], confidential: true });
  assert.match((await p.cmd({ do: "member.add", of: "cline", room })).error, /免費模型/);
  assert.match((await p.cmd({ do: "member.add", of: "cline", room: "r-none" })).error, /沒有這個房間/);
  assert.equal(agent(p, "cline-2"), undefined);
  assert.match((await p.cmd({ do: "member.remove", name: "agy" })).error, /不能收掉/);
});

test("收掉：忙碌、沒交卷、有訊息在等時不收；收掉後離開房間，話還在，名字可以再用", async (t) => {
  const x = await boot({ agy: quiet, "agy-2": async ({ write }) => { await sleep(400); write("", "我是二號"); } }, { offline: ["agy-2"] });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "收掉", members: ["agy"] });
  // Straight into the bridge, in the same moment: over the network it might be ready or done by then.
  const { commands } = x.app, no = (why) => assert.rejects(commands["member.remove"]({ name: "agy-2" }), why);
  commands["member.add"]({ of: "agy", room });
  await no(/正在開/);
  const own = (await p.cmd({ do: "room.create", title: "只有它", members: ["agy-2"] })).room;
  await ready(x, p, "agy-2");
  commands.say({ room, to: ["agy-2"], text: "@agy-2 在嗎" });
  await no(/在等它/);
  await until(() => x.app.router.busy["agy-2"]);
  await no(/正在忙/);
  await until(() => msgs(x, room).some((m) => m.body === "我是二號") && !x.app.router.busy["agy-2"]);
  const { task } = await p.cmd({ do: "task", room, to: "agy-2", title: "丙", text: "做丙" });
  await until(() => !x.app.router.queued("agy-2") && !x.app.router.busy["agy-2"]);
  assert.match((await p.cmd({ do: "member.remove", name: "agy-2" })).error, /還沒交卷：「丙」/);
  await p.cmd({ do: "task.cancel", task });
  assert.ok((await p.cmd({ do: "member.remove", name: "agy-2" })).ok);
  assert.deepEqual(x.herdr.closed, ["agy-2"]);
  assert.deepEqual([x.app.router.rooms[room].members, x.app.router.rooms[own].members], [["agy"], ["agy"]]);
  assert.ok(msgs(x, room).some((m) => m.from === "agy-2") && /收掉了 agy-2/.test(msgs(x, room).at(-1).body));
  assert.ok(!(await (await fetch(`${x.base}/api/bootstrap`)).json()).agents.some((a) => a.name === "agy-2"));
  // a page that opens now must not get the old state from the broker
  const q = await page(x.base); t.after(() => q.c.end(true));
  await sleep(150);
  assert.equal(agent(q, "agy-2"), undefined);
  // a letter that came too late is not spoken by the next one with this name
  const late = join(x.dir, "ws", "outbox", "agy-2", "late.md");
  writeFileSync(late, `---\nroom: ${room}\nto: []\n---\n遲到的話\n`);
  assert.equal((await p.cmd({ do: "member.add", of: "agy", room })).name, "agy-2");
  await sleep(700);
  assert.ok(!existsSync(late) && !msgs(x, room).some((m) => /遲到/.test(m.body)));
});

test("橋接器重開：多開的還在房間裡，叫得動", async (t) => {
  const one = await boot({ agy: quiet, "agy-2": quiet }, { offline: ["agy-2"] });
  const p = await page(one.base);
  const { room } = await p.cmd({ do: "room.create", title: "重開", members: ["agy"] });
  await p.cmd({ do: "member.add", of: "agy", room });
  await ready(one, p, "agy-2");
  p.c.end(true); await one.app.close();
  const two = await boot({ agy: quiet, "agy-2": async ({ write }) => write("", "我還在") }, { dir: one.dir });
  t.after(() => two.app.close());
  const q = await page(two.base); t.after(() => q.c.end(true));
  assert.deepEqual(two.app.router.rooms[room].members, ["agy", "agy-2"]);
  await q.cmd({ do: "say", room, to: ["agy-2"], text: "還在嗎" });
  await until(() => msgs(two, room).some((m) => m.from === "agy-2" && m.body === "我還在"));
});

test("角色卡和模型：沒設過就跟本尊一樣，改了只影響自己，收掉就忘記", async (t) => {
  const x = await boot({ agy: quiet, "agy-2": quiet }, { offline: ["agy-2"] });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const api = async (path, b = {}) => (await fetch(`${x.base}${path}`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify(b) })).json();
  const card = async (n) => (await api("/api/personas")).members.find((m) => m.name === n);
  await api("/api/personas/save", { name: "agy", title: "老師", length: "long", card: "有耐心" });
  await p.cmd({ do: "member.add", of: "agy" });
  assert.deepEqual([(await card("agy-2")).title, (await card("agy-2")).length], ["老師", "long"]);
  await api("/api/personas/save", { name: "agy-2", title: "審查員", length: "short", card: "愛挑錯" });
  assert.deepEqual([(await card("agy")).title, (await card("agy-2")).title], ["老師", "審查員"]);
  await ready(x, p, "agy-2");
  assert.ok((await api("/api/models/set", { name: "agy-2", model: "tiny-free", keep: true })).restarted);
  const { models } = await api("/api/models");
  assert.equal(models["agy-2"].set, "tiny-free"); assert.notEqual(models.agy.set, "tiny-free");
  await until(() => x.herdr.launches.length === 2); await ready(x, p, "agy-2"); await sleep(150);
  assert.ok((await p.cmd({ do: "member.remove", name: "agy-2" })).ok);
  await p.cmd({ do: "member.add", of: "agy" });
  assert.equal((await card("agy-2")).title, "老師");
});

test("有過兄弟的代理，不去猜「資料夾裡最後一個對話」", () => {
  const { codex } = CLIS;
  assert.equal(codex.session({}, true), "--last");
  assert.equal(codex.session({}, false), null);
  assert.equal(codex.session({ labels: { "resume.session": "abc" } }, false), "abc");
});

test("派工給不在房間的在場代理：和點名一樣，自動加入", async (t) => {
  const x = await boot({ agy: quiet, claude: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "派", members: ["agy"] });
  assert.ok((await p.cmd({ do: "task", room, to: "claude", title: "丁", text: "做丁" })).ok);
  assert.deepEqual(x.app.router.rooms[room].members, ["agy", "claude"]);
  assert.ok(!(await p.cmd({ do: "task", room, to: "nobody", title: "戊", text: "x" })).ok);
});

test("對話編號：Agent Resume 或 Revive 的都認得，空的當作沒有", () => {
  const id = (labels) => CLIS.claude.session({ labels });
  assert.equal(id({ "revive.session": "b" }), "b");
  assert.equal(id({ "resume.session": "", "revive.session": "b" }), "b");
  assert.equal(id({ "resume.session": "a" }), "a");
  assert.equal(id({ "resume.session": "a", "revive.session": "" }), "a");
  assert.equal(id({ "resume.session": "a", "revive.session": "b" }), "b"); // "a" may be an old guess
  assert.equal(id({ "resume.session": "" }), null);
  assert.equal(id({}), null);
});
