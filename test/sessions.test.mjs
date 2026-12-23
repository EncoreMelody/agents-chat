import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeHerdr, boot, page, sleep, until } from "./fake.mjs";
import { Sessions } from "../server/sessions.mjs";
import { listText, resume } from "../tools/sessions.mjs";

// Like agy: every start without -s is a new conversation, and its id is only known after the first answer.
let made = 0;
function realistic(h) {
  const ids = {};
  for (const n of Object.keys(h.terminals)) ids[n] = `talk${++made}`;
  const launch = h.launch.bind(h);
  h.launch = async (n, argv) => { await launch(n, argv); const i = argv.indexOf("-s"); ids[n] = i < 0 ? `talk${++made}` : argv[i + 1]; };
  h.info = async (n) => ({ session: h.terminals[n]?.turn > 0 ? ids[n] : undefined });
  return ids;
}
async function setup(t, agents, opt) {
  const x = await boot(agents, opt);
  const ids = realistic(x.herdr);
  const p = await page(x.base);
  let open = true;
  const close = async () => { if (!open) return; open = false; p.c.end(true); await x.app.close(); };
  t.after(close);
  const api = async (path, b = {}) => (await fetch(`${x.base}${path}`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify(b) })).json();
  const say = async (room, to, text) => { const k = x.herdr.sent.length; await p.cmd({ do: "say", room, to: [to], text }); await until(() => x.herdr.sent.length > k && !x.app.router.busy[to] && !x.app.router.queued(to), 12000); };
  const bring = (no) => resume({ base: x.base, dir: join(x.dir, "data"), no, waitS: 10, stepMs: 50 });
  const show = (word) => listText({ dir: join(x.dir, "data"), word, online: Object.keys(x.herdr.terminals) });
  const rows = () => readFileSync(join(x.dir, "data", "sessions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const msgs = (room) => x.app.store.messages(room);
  const settled = (n) => until(async () => { const a = (await (await fetch(`${x.base}/api/bootstrap`)).json()).agents.find((q) => q.name === n); return a && !a.launching; });
  return { x, p, api, say, bring, show, rows, msgs, ids, close, settled };
}

test("索引：編號不變、同一段不重複寫、知道某個時間是哪一段", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agents-chat-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "s.jsonl"), at = (m) => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString();
  const s = new Sessions(path);
  assert.equal(s.note({ agent: "agy", session: "A", room: "r1", at: at(0) }), 1);
  assert.equal(s.note({ agent: "agy", session: "A", room: "r1", at: at(5) }), 1);
  assert.equal(s.rows.length, 1, "nothing new to know");
  s.note({ agent: "agy", session: "A", room: "r2", at: at(6) });
  assert.equal(s.note({ agent: "agy", session: "B", room: "r1", at: at(7) }), 2);
  assert.equal(s.note({ agent: "claude", session: "C", room: "r1", at: at(8) }), 3);
  assert.equal(s.leftAt("agy", "A"), at(7)); assert.equal(s.leftAt("agy", "B"), null);
  s.note({ agent: "agy", session: "A", room: "r1", at: at(9) });
  assert.equal(s.leftAt("agy", "A"), null);
  assert.deepEqual([at(1), at(7), at(8), at(30)].map((x) => s.at("agy", x)), ["A", "B", "B", "A"]);
  assert.equal(s.at("agy", "2025"), null);
  for (const bad of [null, "", "--last", "a b", "x".repeat(99)]) assert.equal(s.note({ agent: "agy", session: bad, room: "r1", at: at(40) }), null);
  const again = new Sessions(path);
  assert.deepEqual(again.list().map((e) => [e.no, e.agent, e.rooms]), [[1, "agy", ["r1", "r2"]], [3, "claude", ["r1"]], [2, "agy", ["r1"]]]);
  assert.equal(again.latest("agy").session, "A");
});

test("GM 換過別的對話再接回：回到清掉的房間，補上錯過的，記得的不重送", async (t) => {
  const got = [];
  const { x, p, api, say, bring, show, msgs, settled } = await setup(t, { agy: ({ text, write }) => { got.push(text); write("", `第 ${got.length} 句`); }, claude: ({ write }) => write("", "我是盜賊") });
  const { room } = await p.cmd({ do: "room.create", title: "龍與地下城", members: ["agy", "claude"] });
  await say(room, "agy", "你是 GM，寶劍藏在井底");
  await until(() => x.app.router && show().then((s) => /#1  agy/.test(s)));
  assert.equal((await api("/api/renew", { name: "agy" })).ok, true);
  assert.ok(msgs(room).some((m) => /換了新對話.*「以前的對話」，選 #1/.test(m.body)), "says how to go back");
  await settled("agy");
  await say(room, "agy", "幫我查天氣");
  await say(room, "claude", "我推開酒館的門");
  await until(async () => /#2  agy.*現在就是這段/.test(await show()));
  await p.cmd({ do: "room.archive", room, archived: true });
  assert.match(await show("地下城"), /龍與地下城（已清掉）/);

  const talks = (await api("/api/sessions")).sessions; // what the page shows
  assert.deepEqual(talks.map((e) => [e.no, e.label, e.now, e.gone, e.rooms.map((r) => [r.title, r.archived]), e.said]).sort((a, b) => a[0] - b[0]).slice(0, 2),
    [[1, "agy", false, false, [["龍與地下城", true]], "第 1 句"], [2, "agy", true, false, [["龍與地下城", true]], "第 2 句"]]);

  const said = await bring(1);
  assert.match(said, /agy 回到對話 #1，在房間「龍與地下城」/); assert.match(said, /chatroom resume 2/);
  assert.equal(x.herdr.argvs.at(-1).at(-2), "-s");
  assert.equal(x.app.router.rooms[room].archived, false);
  assert.ok(msgs(room).some((m) => m.from === "system" && /接回了對話 #1/.test(m.body)));
  assert.match(await bring(1), /現在就在這段對話裡/);
  await say(room, "agy", "繼續冒險");
  assert.ok(!got.at(-1).includes("寶劍藏在井底"), "it still knows that");
  for (const s of ["幫我查天氣", "我推開酒館的門", "我是盜賊", "繼續冒險"]) assert.ok(got.at(-1).includes(s), s);
  await say(room, "agy", "下一步");
  assert.ok(!got.at(-1).includes("我推開酒館的門"), "only once");
  await until(async () => /#1  agy.*現在就是這段/.test(await show()));
});

test("重開機後終端全沒了：索引還在，叫得回來；還沒說話又重開也不會忘", async (t) => {
  const one = await setup(t, { agy: ({ write }) => write("", "歡迎來到酒館") });
  const { room } = await one.p.cmd({ do: "room.create", title: "長篇冒險", members: ["agy"] });
  await one.say(room, "agy", "開場");
  await until(() => one.rows().length === 1);
  await one.close();
  assert.match(await one.show(), /#1  agy/, "the list works while the chat is closed");

  const two = await setup(t, { agy: async () => {} }, { dir: one.x.dir, offline: ["agy"] });
  assert.match(await two.bring(1), /接回來了/);
  assert.ok(two.x.herdr.argvs[0].join(" ").endsWith(`-s ${one.rows()[0].session}`));
  // Nothing was said since, so the program does not tell its id. A change of the model must still keep it.
  assert.equal((await two.api("/api/models/set", { name: "agy", model: "lab/big-2", keep: true })).kept, true);
  await until(() => two.x.herdr.argvs.length === 2);
  assert.ok(two.x.herdr.argvs[1].join(" ").endsWith(`-s ${one.rows()[0].session}`));
});

test("更新到有索引的版本：在場的代理，之前說過話的那段也補登", async (t) => {
  const one = await setup(t, { agy: ({ write }) => write("", "以前說的") });
  const { room } = await one.p.cmd({ do: "room.create", title: "舊房間", members: ["agy"] });
  await one.say(room, "agy", "你好"); await until(() => one.rows().length === 1);
  await one.close(); rmSync(join(one.x.dir, "data", "sessions.jsonl"));
  const { up, info } = FakeHerdr.prototype; t.after(() => Object.assign(FakeHerdr.prototype, { up, info }));
  FakeHerdr.prototype.up = function (n) { up.call(this, n); this.terminals[n].created = Date.now(); }; // like the real one: when the bridge first saw it
  FakeHerdr.prototype.info = async () => ({ session: "old-talk", created_ms: 1 });
  const two = await boot({ agy: async () => {} }, { dir: one.x.dir }); t.after(() => two.app.close());
  assert.deepEqual(two.app.sessions.list().map((e) => [e.no, e.session, e.rooms]), [[1, "old-talk", [room]]]);
});

test("接不回就明講：不偷偷換成新對話，也不關掉現在這段", async (t) => {
  const { x, p, api, say, bring, msgs, ids, settled } = await setup(t, { agy: ({ write }) => write("", "好") });
  const { room } = await p.cmd({ do: "room.create", title: "接不回", members: ["agy"] });
  ids.agy = "gone-1";
  await say(room, "agy", "一"); await until(() => x.app.sessions.find(1));
  await api("/api/renew", { name: "agy" }); await settled("agy");
  await say(room, "agy", "二"); await until(() => x.app.sessions.find(2));
  const closed = x.herdr.closed.length;
  await assert.rejects(bring(1), /存檔已經不在/);
  assert.equal(x.herdr.closed.length, closed, "the present one keeps running");
  await assert.rejects(bring(9), /沒有 #9/);
  assert.match((await api("/api/sessions/resume", { no: "__proto__" })).error, /沒有這個編號/);

  await api("/api/renew", { name: "agy" }); await settled("agy");
  const { task } = await p.cmd({ do: "task", room, to: "agy", title: "丙", text: "做丙" });
  await until(() => !x.app.router.queued("agy") && !x.app.router.busy.agy);
  await assert.rejects(bring(2), /還沒交卷：「丙」/);
  await p.cmd({ do: "task.cancel", task });
  x.herdr.dies = (a) => a.includes("-s");
  const n = x.herdr.launches.length;
  await assert.rejects(bring(2), /#2 接不回來.*沒有幫你換成新對話/);
  await sleep(150);
  assert.equal(x.herdr.launches.length, n + 1, "no empty conversation instead");
  assert.ok(!msgs(room).some((m) => /接回了對話 #2/.test(m.body)));
});

test("收掉的分身也接得回來，名字和房間都一樣；滿了會說", async (t) => {
  const { x, p, say, bring, msgs, settled } = await setup(t, { agy: async () => {}, "agy-2": ({ write }) => write("", "我是城主") }, { offline: ["agy-2"] });
  const { room } = await p.cmd({ do: "room.create", title: "城堡", members: ["agy"] });
  await p.cmd({ do: "member.add", of: "agy", room }); await settled("agy-2");
  await say(room, "agy-2", "你是誰"); await until(() => x.app.sessions.find(1));
  assert.ok((await p.cmd({ do: "member.remove", name: "agy-2" })).ok);
  assert.match(msgs(room).at(-1).body, /收掉了 agy-2。.*「以前的對話」，選 #1/);
  assert.match(await bring(1), /agy-2 回到對話 #1/);
  assert.deepEqual(x.app.router.rooms[room].members, ["agy", "agy-2"]);
  assert.equal(x.herdr.argvs.at(-1).at(-2), "-s");
  assert.ok((await p.cmd({ do: "member.remove", name: "agy-2" })).ok);
  for (let i = 1; i < x.config.MAX_SAME; i++) { x.herdr.agents[`agy-${i + 1}`] ??= async () => {}; await p.cmd({ do: "member.add", of: "agy" }); await settled(`agy-${i + 1}`); }
  await p.cmd({ do: "member.remove", name: "agy-2" }); x.herdr.agents["agy-5"] = async () => {};
  assert.match(await bring(1), /agy-2 回到/);
});

test("接到指定的房間或新房間：記憶跟著走，原本的房間不動，失敗不留下空房間", async (t) => {
  const got = [];
  const { x, p, api, say, msgs, settled } = await setup(t, { agy: ({ text, write }) => { got.push(text); write("", `第 ${got.length} 句`); }, claude: ({ write }) => write("", "好") });
  const make = async (title, members, confidential) => (await p.cmd({ do: "room.create", title, members, confidential })).room;
  const old = await make("舊房間", ["agy"]), other = await make("別的房間", ["claude"]), secret = await make("機密", ["claude"], true);
  const to = (no, where) => api("/api/sessions/resume", { no, ...where }), rooms = () => Object.keys(x.app.router.rooms).length;
  await say(old, "agy", "寶劍在井底"); await until(() => x.app.sessions.find(1));
  await say(other, "claude", "這裡先聊過別的");
  await api("/api/renew", { name: "agy" }); await settled("agy"); await say(old, "agy", "查天氣"); await until(() => x.app.sessions.find(3));

  // nothing is left behind by one that cannot work
  const n = rooms();
  assert.match((await to(1, { room: "__proto__" })).error, /./); assert.match((await to(1, { room: "r-none" })).error, /./);
  assert.match((await to(1, { title: "  " })).error, /房間名稱不能空白/); assert.match((await to(1, { title: "甲", room: other })).error, /只能選一間/);
  const { task } = await p.cmd({ do: "task", room: old, to: "agy", title: "丙", text: "做丙" }); await until(() => !x.app.router.queued("agy") && !x.app.router.busy.agy);
  assert.match((await to(1, { title: "新的" })).error, /還沒交卷/); await p.cmd({ do: "task.cancel", task });
  assert.equal(rooms(), n);

  const r = await to(1, { room: other }); await settled("agy");
  assert.deepEqual([r.ok, r.roomId, r.room], [true, other, "別的房間"]); assert.equal(x.herdr.argvs.at(-1).at(-2), "-s");
  await until(() => msgs(other).some((m) => /接回了對話 #1/.test(m.body))); assert.ok(!msgs(old).some((m) => /接回了對話 #1/.test(m.body)));
  assert.deepEqual(x.app.router.rooms[other].members, ["claude", "agy"]); assert.deepEqual(x.app.router.rooms[old].members, ["agy"]);
  await say(other, "agy", "繼續"); assert.ok(got.at(-1).includes("這裡先聊過別的"), "gets what was said in the room it is new in"); assert.ok(!got.at(-1).includes("查天氣"));

  const now = await to(1, { title: "新 房間" }); // it is in this conversation already: only the room is new
  assert.deepEqual([now.ok, now.already, now.room], [true, true, "新 房間"]); assert.deepEqual(x.app.router.rooms[now.roomId].members, ["agy"]);
  const last = await to(3, { title: "密室", confidential: true }); await settled("agy");
  assert.equal(x.app.router.rooms[last.roomId].confidential, true); await until(() => msgs(last.roomId).some((m) => /接回了對話 #3/.test(m.body)));
  assert.ok((await api("/api/sessions")).sessions.every((e) => e.rooms.every((q) => typeof q.confidential === "boolean"))); assert.ok(secret);
});
