import test from "node:test";
import assert from "node:assert/strict";
import { boot, page, until } from "./fake.mjs";

const call = (x, token) => async (path, v) => { const r = await fetch(`${x.base}${path}`, { method: "POST", headers: { "x-chat-token": token }, body: v && JSON.stringify(v) }); return r.json(); };

test("角色卡：存檔後下一次叫醒就帶著，重開還在", async () => {
  const got = [];
  const x = await boot({ agy: ({ text, write }) => { got.push(text); write("", "好"); }, codex: ({ text, write }) => { got.push(text); write("", "好"); } });
  const p = await page(x.base);
  const api = call(x, p.token);
  const { room } = await p.cmd({ do: "room.create", title: "語氣", members: ["agy", "codex"] });
  await p.cmd({ do: "say", room, to: ["agy"], text: "一" });
  await until(() => got.length === 1);
  assert.match(got[0], /How to answer[\s\S]*Length: 一般/);
  assert.ok(!got[0].includes("character card ("));

  const r = await api("/api/personas/save", { name: "agy", title: "老師", length: "long", card: "用比喻講解" });
  assert.equal(r.ok, true);
  assert.equal((await api("/api/personas/save", { common: "叫我老闆" })).common, "叫我老闆");
  await until(() => p.seen.some((s) => s.topic === "chat/agents/agy/status" && s.m.title === "老師"));
  await until(() => !x.app.router.busy.agy);
  await p.cmd({ do: "say", room, to: ["agy", "codex"], text: "二" });
  await until(() => got.length === 3);
  const agy = got.find((t, i) => i && t.includes("wake-up for agy")), codex = got.find((t) => t.includes("wake-up for codex"));
  assert.match(agy, /Length: 詳細[\s\S]*叫我老闆[\s\S]*character card \(老師\):\n用比喻講解[\s\S]*## Messages/);
  assert.match(codex, /Length: 一般[\s\S]*叫我老闆/);
  assert.ok(!codex.includes("用比喻講解"), "somebody else's card");
  p.c.end(true); await x.app.close();

  const y = await boot({ agy: async () => {} }, { dir: x.dir });
  const b = await (await fetch(`${y.base}/api/bootstrap`)).json();
  const again = await call(y, b.token)("/api/personas");
  await y.app.close();
  assert.equal(again.members.find((m) => m.name === "agy").card, "用比喻講解");
});

test("角色卡：格式不對或沒有權杖都不收，也不會弄壞原本的", async (t) => {
  const x = await boot({ agy: async () => {} }); t.after(() => x.app.close());
  const { token } = await (await fetch(`${x.base}/api/bootstrap`)).json();
  const api = call(x, token);
  const good = { name: "agy", title: "", length: "short", card: "原本的" };
  await api("/api/personas/save", good);
  for (const bad of [{ ...good, name: "nobody" }, { ...good, name: "__proto__" }, { ...good, length: "toString" }, { ...good, card: 5 }, { ...good, card: "字".repeat(5001) }, { ...good, title: "很長".repeat(9) }, { common: "字".repeat(1501) }]) assert.equal((await api("/api/personas/save", bad)).ok, false, JSON.stringify(bad).slice(0, 60));
  assert.equal((await fetch(`${x.base}/api/personas`, { method: "POST" })).status, 403);
  assert.equal((await api("/api/personas")).members.find((m) => m.name === "agy").card, "原本的");
});
