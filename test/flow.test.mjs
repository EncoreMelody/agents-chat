import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import mqtt from "mqtt";
import { boot, page, until, sleep } from "./fake.mjs";

const quiet = async () => {};
const msgs = (x, room) => x.app.store.messages(room);

test("主人點名 → 代理互相點名 → 到上限停下 → 按繼續", async (t) => {
  const x = await boot({ agy: ({ write }) => write("codex", "換你"), codex: ({ write }) => write("agy", "還給你") }, { limits: { maxHandoffs: 3 } });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "接力", members: ["agy", "codex"] });
  assert.ok((await p.cmd({ do: "say", room, to: ["agy"], text: "開始" })).ok);
  await until(() => x.app.router.roomState(room).waiting.length === 1, 25000);
  await sleep(300);
  assert.equal(x.herdr.sent.length, 4); // 1 by the owner + 3 handoffs
  assert.match(msgs(x, room).at(-1).body, /轉手 3 次/);
  const thread = x.app.router.roomState(room).waiting[0].thread;
  assert.ok((await p.cmd({ do: "thread.continue", thread })).ok);
  await until(() => x.herdr.sent.length > 4, 10000);
  assert.ok(p.seen.some((s) => s.topic === `chat/rooms/${room}/messages` && s.m.from === "codex"));
});

test("先說收到再做事：馬上出現在房間、不叫醒別人、不算回答，別的代理不用再讀一次", async (t) => {
  const got = []; let go;
  const ackOf = (text) => /run anything else: (\S+)/.exec(text)[1];
  const x = await boot({
    agy: async ({ text, reply, write }) => { assert.equal(ackOf(text), reply.replace(/\.md$/, "-ack.md")); writeFileSync(ackOf(text), "收到，我先查三個地方 @codex\n"); await new Promise((ok) => { go = ok; }); write("codex", "查好了"); await sleep(600); },
    codex: async ({ text }) => { got.push(text); writeFileSync(ackOf(text), `---\nroom: x\nto: [agy]\n---\n${"長".repeat(700)}`); },
  });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "先回一聲", members: ["agy", "codex"] });
  await p.cmd({ do: "say", room, to: ["agy"], text: "幫我查" });
  const step = (n) => x.app.router.roomState(room).doing[n]?.step;
  await until(() => step("agy") === "read"); await until(() => step("agy") === "work");
  const ack = msgs(x, room).find((m) => m.type === "ack"), asked = msgs(x, room).find((m) => m.from === "owner");
  assert.deepEqual([ack.from, ack.body, ack.in_reply_to, ack.thread_id, ack.mentions], ["agy", "收到，我先查三個地方 @codex", asked.msg_id, asked.thread_id, undefined]);
  await sleep(900); assert.equal(step("agy"), "work", "it is still at work"); assert.equal(x.herdr.sent.length, 1, "nobody is woken by it");
  go(); await until(() => step("agy") === "end"); await until(() => got.length === 1);
  assert.match(got[0], /查好了/); assert.doesNotMatch(got[0], /我先查三個地方/);
  // the second one only says "got it", with a header that asks for more than it may
  await until(() => msgs(x, room).some((m) => /codex 說了收到就停下來/.test(m.body)));
  const long = msgs(x, room).findLast((m) => m.type === "ack"); assert.equal(long.from, "codex"); assert.equal(long.body.length, 601);
  assert.equal(x.herdr.sent.length, 2); await until(() => !Object.keys(x.app.router.roomState(room).doing).length);
});

test("派工先說收到，交了 RESULT.md 就算做完，不會說它沒交", async (t) => {
  const x = await boot({ agy: async ({ text }) => {
    writeFileSync(/run anything else: (\S+)/.exec(text)[1], "收到，照工單做"); const f = /交付：(\S+RESULT\.md)/.exec(text)[1]; await sleep(500); writeFileSync(f, "做好了\nSTATUS: done\n"); } });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "派工", members: ["agy"] });
  await p.cmd({ do: "task", room, to: "agy", title: "小事", text: "做一下" });
  await until(() => msgs(x, room).some((m) => m.type === "result")); await until(() => !x.app.router.busy.agy);
  assert.deepEqual(msgs(x, room).filter((m) => m.from === "agy").map((m) => m.type), ["ack", "result"]); assert.ok(!msgs(x, room).some((m) => /停下來|沒有發言/.test(m.body)));
});

test("重開後歷史和房間還在", async () => {
  const x = await boot({ agy: ({ write }) => write("", "好") });
  const p = await page(x.base);
  const { room } = await p.cmd({ do: "room.create", title: "記得我", members: ["agy"] });
  await p.cmd({ do: "say", room, to: ["agy"], text: "嗨" });
  await until(() => msgs(x, room).some((m) => m.from === "agy"));
  p.c.end(true); await x.app.close();
  const y = await boot({ agy: quiet }, { dir: x.dir });
  const b = await (await fetch(`${y.base}/api/bootstrap`)).json();
  await y.app.close();
  assert.equal(b.rooms[0].title, "記得我");
  assert.deepEqual(b.rooms[0].messages.filter((m) => m.from !== "system").map((m) => m.from), ["owner", "agy"]);
});
