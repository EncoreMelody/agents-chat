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
