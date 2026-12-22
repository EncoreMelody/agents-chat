import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boot, page, until } from "./fake.mjs";

const call = (x, token) => async (path, v) => { const r = await fetch(`${x.base}${path}`, { method: "POST", headers: { "x-chat-token": token }, body: v && JSON.stringify(v) }); return r.json(); };
const part = (r, id) => r.parts.find((p) => p.id === id);

test("底層提示詞：改了下一則就生效，規則改過會叫代理重讀一次，重開還在", async () => {
  const got = [];
  const x = await boot({ agy: ({ text, write }) => { got.push(text); write("", "好"); } });
  const p = await page(x.base);
  const api = call(x, p.token);
  const { room } = await p.cmd({ do: "room.create", title: "提示詞", members: ["agy"] });
  const say = async (text) => { const n = got.length; await until(() => !x.app.router.busy.agy); await p.cmd({ do: "say", room, to: ["agy"], text }); await until(() => got.length > n); return got.at(-1); };

  assert.match(await say("一"), /^\uFEFF?# Chat wake-up for agy\n[\s\S]*new or changed[\s\S]*\nroom: \S+\nto: \[\]\nreply_to: m-[\s\S]*## Messages/);
  assert.ok(!(await say("二")).includes("new or changed"), "it has read the rules");

  const all = await api("/api/prompts");
  const wake = part(all, "wake");
  assert.equal((await api("/api/prompts/save", { id: "wake", text: `${wake.text}\r\n記得叫我老闆` })).ok, true);
  assert.match(await say("訊息裡的 {reply} 不能被換掉"), /訊息裡的 \{reply\} 不能被換掉[\s\S]*\n記得叫我老闆/);

  const rules = part(all, "rules");
  assert.ok(rules.text.includes("{cards}") && !rules.text.includes("CompareTable(columns"));
  const r = await api("/api/prompts/save", { id: "rules", text: `# 我的規則\n要有禮貌\n{cards}` });
  assert.equal(part(r, "rules").changed, true);
  const file = readFileSync(join(x.workspace ?? join(x.dir, "ws"), "AGENT_RULES.md"), "utf8");
  assert.match(file, /^\uFEFF# 我的規則\n要有禮貌\n[\s\S]*CompareTable\(columns/);
  assert.match(await say("三"), /new or changed/);
  assert.ok(!(await say("四")).includes("new or changed"));

  await api("/api/prompts/save", { id: "length-normal", text: "剛剛好就好" });
  assert.match(await say("五"), /Length: 剛剛好就好/);
  assert.equal((await api("/api/personas")).lengths.find((l) => l.id === "normal").prompt, "剛剛好就好");

  await p.cmd({ do: "task", room, to: "agy", title: "量長度", text: "量三次" });
  await until(() => p.seen.some((s) => s.m.type === "request" && s.m.body.startsWith("【派工】量長度\n\n量三次\n\n工單：")));
  p.c.end(true); await x.app.close();

  const y = await boot({ agy: async () => {} }, { dir: x.dir });
  const { token } = await (await fetch(`${y.base}/api/bootstrap`)).json();
  const api2 = call(y, token);
  assert.equal(part(await api2("/api/prompts"), "length-normal").text, "剛剛好就好");
  const back = await api2("/api/prompts/save", { id: "rules", text: null });
  assert.equal(part(back, "rules").text, rules.original);
  assert.equal(part(back, "rules").changed, false);
  await y.app.close();
});

test("底層提示詞：會讓代理收不到或交不了的修改不收", async (t) => {
  const x = await boot({ agy: async () => {} }); t.after(() => x.app.close());
  const { token } = await (await fetch(`${x.base}/api/bootstrap`)).json();
  const api = call(x, token);
  const text = Object.fromEntries((await api("/api/prompts")).parts.map((p) => [p.id, p.text]));
  const bad = [
    ["wake", text.wake.replace("{reply}", "")], ["wake", text.wake.replace("{messages}", "{mesages}")], ["wake", `${text.wake}\n{inbox}`],
    ["line", `${text.line}\nsecond`], ["line", `/${text.line}`], ["line", `請讀 {inbox}`], ["line", `read 請 {inbox}`],
    ["task", text.task.replace("STATUS:", "狀態")], ["rules", ""], ["rules", "字".repeat(20001)], ["rules", 5], ["length-short", " "], ["__proto__", "x"], ["nothing", "x"], [undefined, "x"],
  ];
  for (const [id, v] of bad) assert.equal((await api("/api/prompts/save", { id, text: v })).ok, false, `${id}: ${String(v).slice(0, 60)}`);
  assert.equal((await fetch(`${x.base}/api/prompts`, { method: "POST" })).status, 403);
  assert.deepEqual(Object.fromEntries((await api("/api/prompts")).parts.map((p) => [p.id, p.text])), text);
  // the longest one allowed, in Chinese, arrives whole
  const long = "規則".repeat(10000);
  assert.equal(part(await api("/api/prompts/save", { id: "rules", text: long }), "rules").text, long);
});

test("底層提示詞：存的內容不合新格式時先用原版，並說明原因", async () => {
  const x = await boot({ agy: async () => {} });
  const { token } = await (await fetch(`${x.base}/api/bootstrap`)).json();
  await call(x, token)("/api/prompts/save", { id: "dispatch", text: "派工 {title} {body} {folder}" });
  await x.app.close();
  const file = join(x.dir, "data", "prompts.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  saved.dispatch = { text: "只有 {title}", base: "old" };
  writeFileSync(file, JSON.stringify(saved));
  const got = [];
  const y = await boot({ agy: ({ text, write }) => { got.push(text); write("", "好"); } }, { dir: x.dir });
  const p = await page(y.base);
  const d = part(await call(y, p.token)("/api/prompts"), "dispatch");
  assert.match(d.unfit, /\{body\}/);
  assert.equal(d.text, "只有 {title}");
  const { room } = await p.cmd({ do: "room.create", title: "舊格式", members: ["agy"] });
  await p.cmd({ do: "task", room, to: "agy", title: "甲", text: "乙" });
  await until(() => got.length === 1);
  assert.match(got[0], /【派工】甲\n\n乙/);
  p.c.end(true); await y.app.close();
});
