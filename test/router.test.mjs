import test from "node:test";
import assert from "node:assert/strict";
import { Router } from "../server/router.mjs";

const limits = { maxHandoffs: 6, debounceMs: 2000, debounceMaxMs: 10000, wakesPerRoomPerHour: 30 };
const members = { agy: { free: false }, codex: { free: false }, cline: { free: true } };
const all = () => true;
const setup = (over = {}) => {
  const r = new Router({ limits: { ...limits, ...over }, members });
  r.createRoom({ id: "r1", title: "一", members: ["agy", "codex", "cline"], now: 0 });
  let n = 0;
  const say = (from, to, at, extra = {}) => { const id = `m${++n}`; return { id, ...r.accept({ id, room: "r1", from, to, at, ...extra }) }; };
  return { r, say };
};

test("沒點名就不叫醒任何人", () => {
  const { r, say } = setup();
  say("owner", [], 0); say("agy", [], 0);
  assert.equal(r.due(99999, all).wakes.length, 0);
});

test("只叫醒被點名的人；離線的留在佇列", () => {
  const { r, say } = setup();
  say("owner", ["codex"], 0);
  assert.equal(r.due(5000, () => false).wakes.length, 0);
  assert.equal(r.queued("codex"), 1);
  assert.deepEqual(r.due(5000, all).wakes.map((w) => w.agent), ["codex"]);
  assert.equal(r.queued("codex"), 0);
});

test("2 秒內的訊息合併成一次喚醒；一直來也不會無限等", () => {
  const { r, say } = setup();
  const a = say("owner", ["agy"], 0);
  say("owner", ["agy"], 1000, { thread: a.thread });
  assert.equal(r.due(2500, all).wakes.length, 0);
  const { wakes } = r.due(3000, all);
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0].msgIds.length, 2);
  const s = setup();
  const b = s.say("owner", ["agy"], 0);
  for (let t = 1000; t <= 10000; t += 1000) s.say("owner", ["agy"], t, { thread: b.thread });
  assert.equal(s.r.due(10000, all).wakes.length, 1);
});

test("一位代理同時只處理一次喚醒，其餘排隊", () => {
  const { r, say } = setup();
  say("owner", ["agy"], 0);
  assert.equal(r.due(3000, all).wakes.length, 1);
  say("owner", ["agy"], 3000);
  assert.equal(r.due(9000, all).wakes.length, 0);
  r.release("agy");
  assert.equal(r.due(9000, all).wakes.length, 1);
});

test("代理互相點名到上限就停，主人按繼續才放行", () => {
  const { r, say } = setup();
  const first = say("owner", ["agy"], 0);
  const names = ["agy", "codex"];
  let last;
  for (let i = 0; i < 7; i++) last = say(names[i % 2], [names[(i + 1) % 2]], 10 + i, { thread: first.thread });
  assert.equal(last.handoffs, 6);
  assert.match(last.notices[0], /轉手 6 次/);
  assert.deepEqual(r.roomState("r1").waiting, [{ thread: first.thread, held: ["codex"] }]);
  const before = r.queue.length;
  assert.equal(r.continueThread(first.thread, 100), 1);
  assert.equal(r.queue.length, before + 1);
  assert.equal(r.roomState("r1").waiting.length, 0);
});

test("分岔點名也算進同一串的上限", () => {
  const { r, say } = setup({ maxHandoffs: 3 });
  const f = say("owner", ["agy"], 0);
  say("agy", ["codex", "cline"], 1, { thread: f.thread });
  const x = say("codex", ["agy", "cline"], 2, { thread: f.thread });
  assert.equal(x.handoffs, 3);
  assert.equal(r.threads[f.thread].held.length, 1);
});

test("主人在同一串說話，轉手數歸零", () => {
  const { r, say } = setup();
  const f = say("owner", ["agy"], 0);
  say("agy", ["codex"], 1, { thread: f.thread });
  say("owner", [], 2, { thread: f.thread });
  assert.equal(r.threads[f.thread].handoffs, 0);
});

test("只有主人能點名 all；代理不能點自己或不在房間的人", () => {
  const { r, say } = setup();
  assert.deepEqual(say("owner", ["all"], 0).mentions, ["agy", "codex", "cline"]);
  const x = say("agy", ["all", "agy", "nobody"], 1);
  assert.deepEqual(x.mentions, []);
  assert.equal(x.notices.length, 2);
  assert.equal(r.queue.length, 3);
});

test("代理沒寫 reply_to 時，算進它正在處理的那一串", () => {
  const { r, say } = setup();
  const f = say("owner", ["agy"], 0);
  r.due(3000, all);
  assert.equal(say("agy", ["codex"], 3001).thread, f.thread);
});

test("別的房間的 thread 不能拿來用", () => {
  const { r, say } = setup();
  const f = say("owner", [], 0);
  r.createRoom({ id: "r2", title: "二", members: ["agy"], now: 0 });
  assert.equal(r.accept({ id: "z", room: "r2", from: "agy", to: [], thread: f.thread, at: 1 }).thread, "z");
});

test("每小時喚醒上限：超過就排隊，只提醒一次，時間過了會恢復", () => {
  const { r, say } = setup({ wakesPerRoomPerHour: 2 });
  for (let i = 0; i < 2; i++) { say("owner", ["agy"], i * 5000); assert.equal(r.due(i * 5000 + 3000, all).wakes.length, 1); r.release("agy"); }
  say("owner", ["agy"], 20000);
  const x = r.due(30000, all);
  assert.equal(x.wakes.length, 0); assert.equal(x.notices.length, 1);
  assert.equal(r.due(31000, all).notices.length, 0);
  assert.equal(r.due(3600_000 + 9000, all).wakes.length, 1);
});

test("房間暫停只擋那一間；全部暫停全擋", () => {
  const { r, say } = setup();
  r.createRoom({ id: "r2", title: "二", members: ["agy"], now: 0 });
  say("owner", ["agy"], 0);
  r.accept({ id: "z", room: "r2", from: "owner", to: ["agy"], at: 0 });
  r.pause("r1", true); r.pause(null, true);
  assert.equal(r.due(5000, all).wakes.length, 0);
  r.pause(null, false);
  assert.deepEqual(r.due(5000, all).wakes.map((w) => w.room), ["r2"]);
  r.release("agy"); r.pause("r1", false);
  assert.deepEqual(r.due(5000, all).wakes.map((w) => w.room), ["r1"]);
});

test("機密房間不收免費模型", () => {
  const { r } = setup();
  assert.throws(() => r.createRoom({ id: "s", title: "密", members: ["agy", "cline"], confidential: true, now: 0 }), /免費模型/);
  assert.equal(r.rooms.s, undefined);
  r.createRoom({ id: "s", title: "密", members: ["agy"], confidential: true, now: 0 });
  assert.throws(() => r.setMembers("s", ["cline"]), /免費模型/);
  assert.throws(() => r.createRoom({ id: "p", title: "x", members: ["constructor"], now: 0 }), /沒有這位成員/);
});

test("重開後佇列和轉手數還在", () => {
  const { r, say } = setup();
  const f = say("owner", ["agy"], 0); say("agy", ["codex"], 1, { thread: f.thread });
  const r2 = new Router({ limits, members, state: JSON.parse(JSON.stringify(r.snapshot())) });
  assert.equal(r2.threads[f.thread].handoffs, 1);
  assert.equal(r2.due(9000, all).wakes.length, 2);
});

test("收起房間：等待中的點名都作廢，打開後不會突然叫醒人", () => {
  const { r, say } = setup({ maxHandoffs: 1 });
  const f = say("owner", ["codex"], 0); say("agy", ["codex", "cline"], 1, { thread: f.thread });
  assert.equal(r.roomState("r1").waiting.length, 1);
  r.archive("r1", true); r.archive("r1", false);
  assert.equal(r.due(9999, all).wakes.length, 0);
  assert.equal(r.roomState("r1").waiting.length, 0);
});

test("移出房間：排隊和等「繼續」的點名都作廢；正在回這間的、最後一位不能移", () => {
  const { r, say } = setup({ maxHandoffs: 1 });
  const f = say("owner", ["codex"], 0); say("agy", ["codex", "cline"], 1, { thread: f.thread });
  const n = r.room("r1").members.length;
  r.kick("r1", "cline"); assert.equal(r.room("r1").members.length, n - 1);
  assert.ok(!r.roomState("r1").waiting.some((w) => w.held.includes("cline")));
  assert.throws(() => r.kick("r1", "cline"), /不在這個房間/);
  assert.deepEqual(r.due(9999, all).wakes.map((w) => w.agent), ["codex"]);
  assert.throws(() => r.kick("r1", "codex"), /做完才能移出/);
  r.release("codex"); for (const m of r.room("r1").members.slice(1)) r.kick("r1", m);
  r.kick("r1", r.room("r1").members[0]); assert.deepEqual(r.room("r1").members, []); // also the last one
});
