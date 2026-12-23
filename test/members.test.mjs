import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import mqtt from "mqtt";
import { boot, page, until, sleep } from "./fake.mjs";
import { Herdr } from "../server/herdr.mjs";

const quiet = async () => {};
const msgs = (x, room) => x.app.store.messages(room);

test("+ 叫起來：排隊一次一位，在線的只加入房間，太忙會重試，失敗會寫原因", async (t) => {
  const x = await boot({ agy: quiet, codex: quiet, claude: quiet, cline: quiet }, { offline: ["codex", "claude", "cline"] });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "叫人", members: ["agy"] });
  x.herdr.busyFor = 2; x.herdr.broken = "cline";
  const r = await p.cmd({ do: "member.start", room, names: ["agy", "codex", "claude", "cline"] });
  assert.deepEqual(r.starting, ["codex", "claude", "cline"]);
  assert.deepEqual(x.app.router.rooms[room].members, ["agy", "codex", "claude", "cline"]);
  await until(() => x.herdr.launches?.length === 5);
  await sleep(150);
  assert.deepEqual(x.herdr.launches, ["codex", "codex", "codex", "claude", "cline"]);
  assert.ok(x.herdr.terminals.claude);
  assert.match(p.seen.filter((s) => s.topic === "chat/agents/cline/status").at(-1).m.launchError, /cannot start/);
  assert.equal(x.herdr.sent.length, 0); // starting somebody never wakes them
});

test("主人點名不在房間的在場代理：自動加入並叫醒；機密房間擋免費模型", async (t) => {
  const x = await boot({ agy: quiet, codex: ({ write }) => write("", "我來了"), cline: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "加人", members: ["agy"] });
  await p.cmd({ do: "say", room, to: ["codex"], text: "@codex 來一下" });
  await until(() => msgs(x, room).some((m) => m.from === "codex"));
  const secret = (await p.cmd({ do: "room.create", title: "密", members: ["agy"], confidential: true })).room;
  assert.match((await p.cmd({ do: "say", room: secret, to: ["cline"], text: "x" })).error, /免費模型/);
  assert.equal(msgs(x, secret).length, 0);
});

test("終端跳出詢問時：不打字、只提醒一次、回答完自動送出", async (t) => {
  const x = await boot({ agy: ({ write }) => write("", "收到") });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "詢問", members: ["agy"] });
  x.herdr.dialog = "agy";
  await p.cmd({ do: "say", room, to: ["agy"], text: "在嗎" });
  await sleep(1200);
  assert.equal(x.herdr.sent.length, 0);
  assert.equal(msgs(x, room).filter((m) => /跳出詢問/.test(m.body)).length, 1);
  x.herdr.dialog = null;
  await until(() => msgs(x, room).some((m) => m.from === "agy"));
  assert.equal(x.app.router.wakes[room].length, 1);
});

test("還沒回報狀態的終端絕不送字（畫面可能是選單），並標示要主人去看", async (t) => {
  const x = await boot({ agy: ({ write }) => write("", "好") });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "選單", members: ["agy"] });
  x.herdr.terminals.agy.state = "unknown";
  await p.cmd({ do: "say", room, to: ["agy"], text: "在嗎" });
  await sleep(900);
  assert.equal(x.herdr.sent.length, 0);
  assert.equal(p.seen.filter((s) => s.topic === "chat/agents/agy/status").at(-1).m.attention, true);
  x.herdr.terminals.agy.state = "idle";
  await until(() => msgs(x, room).some((m) => m.from === "agy"));
});

test("一直沒回報狀態的終端：和「等你回答」分開標示，可以重開，排隊的訊息會送到", async (t) => {
  const x = await boot({ agy: ({ write }) => write("", "好") }, { limits: { silentMs: 600 } });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "沒開好", members: ["agy"] });
  const renew = () => fetch(`${x.base}/api/renew`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify({ name: "agy" }) });
  const state = () => p.seen.filter((s) => s.topic === "chat/agents/agy/status").at(-1).m;
  Object.assign(x.herdr.terminals.agy, { state: "unknown", created: Date.now() });
  await p.cmd({ do: "say", room, to: ["agy"], text: "在嗎" });
  assert.equal((await renew()).ok, false); // it may still be starting
  assert.equal(x.herdr.closed, undefined);
  await until(() => state().silent);
  assert.equal(state().attention, true);
  assert.equal(x.herdr.sent.length, 0);
  const r = await renew();
  assert.ok(r.ok, await r.text());
  assert.deepEqual(x.herdr.closed, ["agy"]);
  await until(() => msgs(x, room).some((m) => m.from === "agy" && m.body.includes("好")));
  assert.equal(state().silent, false);
});

test("沒回報狀態的分身收得掉，有訊息在排隊、問不到對話編號也不擋；忙碌和等回答的照舊不能重開", async (t) => {
  const x = await boot({ agy: quiet, "agy-2": quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "分身", members: ["agy"] });
  assert.ok((await p.cmd({ do: "member.add", of: "agy", room })).ok);
  const state = () => p.seen.filter((s) => s.topic === "chat/agents/agy-2/status").at(-1)?.m;
  const renew = async () => { const r = await fetch(`${x.base}/api/renew`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify({ name: "agy-2" }) }); return { ok: r.ok, ...(await r.json()) }; };
  await until(() => x.herdr.terminals["agy-2"] && state() && !state().launching);
  x.herdr.info = async () => null; // nothing is known about its conversation
  for (const s of ["working", "blocked"]) {
    x.herdr.terminals["agy-2"].state = s;
    await sleep(150);
    assert.equal(state().silent, false);
    assert.match((await renew()).error, /正在忙/);
  }
  x.herdr.terminals["agy-2"].state = "unknown";
  await p.cmd({ do: "say", room, to: ["agy-2"], text: "還好嗎" });
  x.herdr.terminals["agy-2"].created = Date.now() + 60_000; // still starting: the message may yet be answered
  await sleep(150);
  assert.match((await p.cmd({ do: "member.remove", name: "agy-2" })).error, /還有訊息在等它/);
  x.herdr.terminals["agy-2"].created = 0;
  await until(() => state().silent && state().queued === 1);
  assert.ok((await p.cmd({ do: "member.remove", name: "agy-2" })).ok);
  assert.deepEqual(x.herdr.closed, ["agy-2"]);
  assert.equal(x.herdr.sent.length, 0);
  assert.ok(msgs(x, room).some((m) => m.from === "system" && m.body.includes("1 則訊息一起取消")));
});

test("狀態更新不會被後發的訊息擠掉", async (t) => {
  const x = await boot({ agy: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "順序", members: ["agy"] });
  for (let i = 0; i < 20; i++) {
    await p.cmd({ do: "room.pause", room, paused: i % 2 === 0 });
    await sleep(15);
    assert.equal(p.seen.filter((s) => s.topic === `chat/rooms/${room}/state`).at(-1).m.paused, i % 2 === 0, `round ${i}`);
  }
});

test("剛開好的代理先等一下才送第一句", async (t) => {
  const x = await boot({ cline: ({ write }) => write("", "到") }, { limits: { warmupMs: 1000 } });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  x.herdr.terminals.cline.ready = Date.now();
  const { room } = await p.cmd({ do: "room.create", title: "暖機", members: ["cline"] });
  await p.cmd({ do: "say", room, to: ["cline"], text: "在嗎" });
  await sleep(500);
  assert.equal(x.herdr.sent.length, 0);
  await until(() => msgs(x, room).some((m) => m.from === "cline"));
});

test("字還留在輸入框才補一次 Enter；已經在動、在問問題、畫面上沒有就不按", async () => {
  const run = async ({ status, turn = 1, screen }) => {
    const calls = []; let after = false;
    const exec = async (_, a) => {
      calls.push(a[0]);
      if (a[0] === "ls") return JSON.stringify({ terminals: [{ name: "chat-codex", address: "t1", state: "live", status: after ? status : "idle", turn: after ? turn : 1 }] });
      if (a[0] === "send") { after = true; return "{}"; }
      return a[0] === "read" ? screen : "{}";
    };
    const h = new Herdr({ hc: "hc", exec, nudgeMs: 1 });
    await h.refresh();
    await h.send("codex", "Read x/w-abc-123.md", "w-abc-123");
    return calls.filter((c) => c === "keys").length;
  };
  const stuck = "› Read x/w-abc-\n  123.md";
  assert.equal(await run({ status: "idle", screen: stuck }), 1);
  assert.equal(await run({ status: "working", screen: stuck }), 0);
  assert.equal(await run({ status: "blocked", screen: stuck }), 0);
  assert.equal(await run({ status: null, screen: stuck }), 0);
  assert.equal(await run({ status: "done", turn: 2, screen: stuck }), 0);
  assert.equal(await run({ status: "idle", screen: "› Ask Codex to do anything" }), 0);
});

test("橋接器重開後才交的回覆，沒寫 room 也找得到房間", async (t) => {
  const x = await boot({ cline: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "晚交", members: ["cline"] });
  writeFileSync(join(x.config.WORKSPACE, "inbox", "cline", "w-late.md"), `\uFEFF# Chat\n\nroom: ${room} (晚交)\n`);
  writeFileSync(join(x.config.WORKSPACE, "outbox", "cline", "w-late.md"), "抱歉晚了");
  assert.equal((await until(() => msgs(x, room).find((m) => m.from === "cline"))).body, "抱歉晚了");
});

test("同一份回覆重寫一次不會貼兩次；內容不同才算新的發言", async (t) => {
  const x = await boot({ codex: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "重複", members: ["codex"] });
  const f = join(x.config.WORKSPACE, "outbox", "codex", "w-1.md");
  const said = () => msgs(x, room).filter((m) => m.from === "codex").map((m) => m.body);
  const put = async (body) => { writeFileSync(f, `---\nroom: ${room}\nto: []\n---\n${body}\n`); await until(() => !readdirSync(join(x.config.WORKSPACE, "outbox", "codex")).includes("w-1.md")); };
  await put("HI"); await put("HI"); await put("補充");
  assert.deepEqual(said(), ["HI", "補充"]);
});

test("房間改名、移出成員：全頁同步、記在房間，@ 一下就回來", async (t) => {
  const x = await boot({ agy: quiet, codex: quiet }); t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "舊名", members: ["agy", "codex"] });
  assert.equal((await p.cmd({ do: "room.rename", room, title: "  新的\n名字 " })).ok, true);
  await until(() => p.seen.some((s) => s.topic === `chat/rooms/${room}/state` && s.m.title === "新的 名字"));
  for (const title of ["", "   ", null, "長".repeat(61)]) assert.equal((await p.cmd({ do: "room.rename", room, title })).ok, false);
  assert.equal((await p.cmd({ do: "room.rename", room: "__proto__", title: "x" })).ok, false);
  assert.equal((await p.cmd({ do: "room.kick", room, name: "codex" })).ok, true);
  assert.deepEqual(x.app.router.rooms[room].members, ["agy"]);
  assert.ok(msgs(x, room).some((m) => /Codex 離開房間/.test(m.body)));
  assert.ok(x.herdr.terminals.codex, "its terminal stays open");
  await p.cmd({ do: "say", room, to: ["codex"], text: "回來" });
  assert.deepEqual(x.app.router.rooms[room].members, ["agy", "codex"]);
});

test("從設定拿掉一位代理：舊房間照常能用，它的舊訊息還在，等它的點名作廢", async (t) => {
  const one = await boot({ agy: quiet, codex: async (a) => a.write("", "我是 codex") });
  let p = await page(one.base);
  const { room } = await p.cmd({ do: "room.create", title: "舊房間", members: ["agy", "codex"] });
  const only = (await p.cmd({ do: "room.create", title: "只有它", members: ["codex"] })).room;
  await p.cmd({ do: "say", room, to: ["codex"], text: "在嗎" });
  await until(() => msgs(one, room).some((x) => x.from === "codex"));
  await p.cmd({ do: "pause", room, on: true }); await p.cmd({ do: "say", room, to: ["codex"], text: "還沒送出的" });
  p.c.end(true); await one.app.close();

  const { codex: _, ...members } = one.config.MEMBERS;
  const two = await boot({ agy: quiet, claude: quiet }, { dir: one.dir, members }); t.after(() => two.app.close());
  p = await page(two.base); t.after(() => p.c.end(true));
  assert.deepEqual(two.app.router.rooms[room].members, ["agy"]);
  assert.ok(!two.app.router.queue.some((q) => q.agent === "codex"));
  assert.ok(msgs(two, room).some((x) => x.from === "codex"));
  assert.equal((await p.cmd({ do: "say", room, to: ["claude"], text: "你也來" })).ok, true);
  assert.deepEqual(two.app.router.rooms[room].members, ["agy", "claude"]);
  assert.equal((await p.cmd({ do: "say", room: only, to: ["agy"], text: "換你" })).ok, true);
  assert.equal((await p.cmd({ do: "say", room, to: ["codex"], text: "?" })).ok, false);
});
