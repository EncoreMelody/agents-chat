import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import mqtt from "mqtt";
import { boot, page, until, sleep } from "./fake.mjs";

const quiet = async () => {};
const msgs = (x, room) => x.app.store.messages(room);

test("派工：寫 TASK.md，有 STATUS 才算交卷", async (t) => {
  const x = await boot({ agy: ({ write }) => write("", "我先看規格") });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "派工", members: ["agy"] });
  const { task } = await p.cmd({ do: "task", room, to: "agy", title: "測試", text: "做一件事" });
  const dir = join(x.config.WORKSPACE, "tasks", task);
  assert.match(readFileSync(join(dir, "TASK.md"), "utf8"), /做一件事/);
  writeFileSync(join(dir, "RESULT.md"), "寫到一半");
  await sleep(900);
  assert.equal(x.app.tasks[task].state, "open");
  writeFileSync(join(dir, "RESULT.md"), "結果\nSTATUS: done | partial | failed\nSTATUS: partial\nOUTPUT: a\nNOTES: none\n");
  await until(() => x.app.tasks[task].state === "partial");
  assert.equal(msgs(x, room).at(-1).type, "result");
});

test("沒發言、寫錯格式、不在房間、寫到一半", async (t) => {
  const x = await boot({ agy: quiet, codex: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "錯誤", members: ["agy"] });
  await p.cmd({ do: "say", room, to: ["agy"], text: "在嗎" });
  await until(() => msgs(x, room).some((m) => /沒有發言/.test(m.body)), 9000);
  const out = join(x.config.WORKSPACE, "outbox");
  writeFileSync(join(out, "codex", "a.md"), `---\nroom: ${room}\n---\n我不在這裡`);
  await until(() => readdirSync(join(out, "codex", "rejected")).length === 1);
  assert.ok(!msgs(x, room).some((m) => m.from === "codex"));
  // still growing: must not be read early
  const f = join(out, "agy", "b.md");
  for (let i = 1; i <= 5; i++) { writeFileSync(f, `---\nroom: ${room}\nfrom: owner\n---\n${"字".repeat(i * 10)}`); await sleep(150); assert.ok(!msgs(x, room).some((m) => m.from === "agy")); }
  const m = await until(() => msgs(x, room).find((y) => y.from === "agy"));
  assert.equal(m.body.length, 50); // whole text, and the forged "from" was ignored
  writeFileSync(join(out, "agy", "c.md"), Buffer.from([0x2d, 0xa4, 0xa4, 0xa4, 0xe5])); // Big5
  await until(() => readdirSync(join(out, "agy", "rejected")).length === 1);
});

test("blocked 時不送字，主人放行後才繼續", async (t) => {
  const x = await boot({ agy: ({ terminal }) => { terminal.state = "blocked"; terminal.kind = "permission"; } });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "卡住", members: ["agy"] });
  await p.cmd({ do: "say", room, to: ["agy"], text: "一" });
  await until(() => x.herdr.terminals.agy.state === "blocked");
  await p.cmd({ do: "say", room, to: ["agy"], text: "二" });
  await sleep(600);
  assert.equal(x.herdr.sent.length, 1);
  assert.equal(p.seen.filter((s) => s.topic === "chat/agents/agy/status").at(-1).m.state, "blocked");
});
