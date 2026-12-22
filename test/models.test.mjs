import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boot, page, sleep, until } from "./fake.mjs";
import { CLIS, Models } from "../server/models.mjs";
import { MEMBERS } from "../config.mjs";

const setup = async (t, agents, opt) => {
  const x = await boot(agents, opt); t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  return { x, p, api: async (path, v) => (await fetch(`${x.base}${path}`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify(v ?? {}) })).json() };
};

test("從真的畫面認出型號", () => {
  const m = new Models({ members: MEMBERS });
  assert.equal(m.now("agy", "回覆 · Gemini Old · low\n? for shortcuts        auto · Gemini Neon · medium   "), "Gemini Neon · medium");
  assert.equal(m.now("claude", "❯ \n  Sonnet 5.6 │ 📁 agents-chat │ ctx ▓▓░ 59% │ 5h"), "Sonnet 5.6");
  assert.equal(m.now("codex", "› Ask Codex to do anything\n  GPT-6-Luna medium · D:\\Documents\\agents-chat-codex · Handle"), "GPT-6-Luna medium");
  assert.equal(m.now("cline", "❯ Ask anything...\n Nemotron 3.5 Super VL (free) (high) ██████ (38,317) $0.00     ○ Plan ● Act (Tab)"), "Nemotron 3.5 Super VL (free) (high)");
  assert.equal(m.now("opencode", "     Build · Muse Ember 1.1 Free · 26.5s\n  ┃\n  ┃  Build · Hy4 flash Free OpenCode API · high\n  ╹▀▀"), "Hy4 flash Free OpenCode API · high");
  assert.equal(m.now("agy", "什麼都沒有"), null);
});

test("啟動指令：型號和要接回的對話放對位置", () => {
  const m = new Models({ members: MEMBERS });
  const line = (n, session) => m.argv(n, { model: "M", session }).slice(1).join(" ");
  assert.equal(line("agy", "S"), "--model M --conversation S");
  assert.match(line("claude", "S"), /^--model M --resume S --permission-mode .*--allowedTools Read Write Edit Glob Grep$/);
  assert.match(line("codex", "--last"), /^resume --last -m M --no-daemon /);
  assert.match(line("codex"), /^-m M --no-daemon /);
  assert.match(line("cline", "S"), /-i -P cline -m M --id S$/);
  assert.equal(CLIS.opencode.keeps, false);
  for (const bad of ["", "-x", "--yolo", "a b", "a;b", "a\nb", null, 5, "x".repeat(130)]) assert.throws(() => Models.check(bad), /格式/);
  for (const good of ["opus", "gpt-6.2-sol", "cline-free/nemotron-3.5-super-vl", "amazon-bedrock/amazon.nova-lite-v1:0", "claude-opus-5-6[1m]"]) Models.check(good);
});

test("換模型：關掉重開、接回對話、記住選擇，忙的時候不換", async (t) => {
  let free; const wait = new Promise((r) => { free = r; });
  const { x, p, api } = await setup(t, { agy: async ({ write }) => { await wait; write("", "好"); }, codex: async () => {} });
  assert.deepEqual((await api("/api/models/list", { name: "agy" })).list.map((m) => m.id), ["tiny-free", "lab/big-2"]);
  await api("/api/personas/save", { name: "agy", title: "老師", length: "long", card: "留著" });
  assert.deepEqual(await api("/api/models/set", { name: "agy", model: "lab/big-2", keep: true }), { ok: true, restarted: true, kept: true });
  await until(() => x.herdr.terminals.agy && !p.seen.at(-1)?.m.launching);
  assert.deepEqual(x.herdr.argvs, [["agy", "go", "-m", "lab/big-2", "-s", "s-agy"]]);
  assert.deepEqual(x.herdr.closed, ["agy"]);
  await until(async () => (await api("/api/models")).models.agy.now === "lab/big-2");
  const me = (await api("/api/personas")).members.find((m) => m.name === "agy");
  assert.equal(me.card, "留著");
  await api("/api/personas/save", { name: "agy", title: "", length: "short", card: "" });
  assert.equal((await api("/api/models")).models.agy.set, "lab/big-2", "saving the card must not lose the model");

  const { room } = await p.cmd({ do: "room.create", title: "忙", members: ["agy"] });
  await p.cmd({ do: "say", room, to: ["agy"], text: "做事" });
  await until(() => x.herdr.sent.length === 1);
  assert.match((await api("/api/models/set", { name: "agy", model: "tiny-free", keep: true })).error, /正在忙/);
  assert.deepEqual(x.herdr.closed, ["agy"]);
  free();
  for (const bad of [{ name: "agy", model: "--yolo" }, { name: "__proto__", model: "x" }, { name: "nobody", model: "x" }]) assert.equal((await api("/api/models/set", bad)).ok, false);
});

test("換模型：開新對話時會重讀房間；接不回對話就改開新的；型號不能用會說", async (t) => {
  const got = [];
  const { x, p, api } = await setup(t, { opencode: ({ text, write }) => { got.push(text); write("", "收到"); }, codex: async () => {} });
  const { room } = await p.cmd({ do: "room.create", title: "記性", members: ["opencode"] });
  for (const [i, s] of ["暗號是企鵝", "第二句"].entries()) { await p.cmd({ do: "say", room, to: ["opencode"], text: s }); await until(() => got.length === i + 1); await until(() => !x.app.router.busy.opencode); }
  assert.ok(!got[1].includes("暗號是企鵝"), "it still remembers, no need to send it again");
  assert.equal((await api("/api/models/set", { name: "opencode", model: "tiny-free", keep: true })).kept, false);
  await until(() => x.herdr.terminals.opencode && !x.app.commands["member.start"]({ names: ["opencode"] }).starting.length);
  await p.cmd({ do: "say", room, to: ["opencode"], text: "暗號是什麼" });
  await until(() => got.length === 3, 12000);
  assert.ok(got[2].includes("暗號是企鵝"));

  x.herdr.dies = (a) => a.includes("-s");
  await api("/api/models/set", { name: "codex", model: "tiny-free", keep: true });
  await until(() => x.herdr.terminals.codex);
  assert.equal(x.herdr.argvs.filter((a) => a[0] === "codex").length, 2);
  await until(async () => (await api("/api/models/set", { name: "codex", model: "tiny-free", keep: false })).ok);
  x.herdr.dies = () => true;
  await until(() => p.seen.some((s) => s.topic === "chat/agents/codex/status" && /馬上就結束.*tiny-free/.test(s.m.launchError ?? "")));
});

test("終端說自己有空、其實在問問題：不打字，改到網頁問主人", async (t) => {
  const real = new Models({ members: MEMBERS });
  assert.equal(real.asks("cline", readFileSync(new URL("./screens/cline-trust.txt", import.meta.url), "utf8")), true);
  assert.equal(real.asks("cline", "◇  Do you trust the files in this folder?\n│  No, exit"), false);
  assert.equal(real.asks("agy", "◆"), false);
  // opencode 2.x, packages/tui/src/component/dialog-update.tsx: Enter means "Update" as soon as it opens
  const box = (...lines) => lines.map((l) => `          ${l.padEnd(60)}`).join("\n");
  assert.equal(real.asks("opencode", readFileSync(new URL("./screens/opencode-update.txt", import.meta.url), "utf8")), true);
  assert.equal(real.asks("opencode", box("Update", "Update successful! Restart closes OpenCode", "                                       Skip    Restart")), true);
  assert.equal(real.asks("opencode", box("Updating OpenCode", "⠋ Installing OpenCode 2.6.7…")), true);
  assert.equal(real.asks("opencode", box("What is new", "                                            ok  enter")), true);
  assert.equal(real.asks("opencode", "I would skip updates today.\n┃  Build · Some Model  OpenCode"), false);

  const { x, p, api } = await setup(t, { cline: ({ write }) => write("", "收到") });
  x.herdr.ask("cline", ["◆  Do you trust the files in this folder?", "│  ● Yes, I trust this folder", "│  ○ No, exit"], []);
  x.herdr.terminals.cline.state = "idle";
  const { room } = await p.cmd({ do: "room.create", title: "信任", members: ["cline"] });
  await p.cmd({ do: "say", room, to: ["cline"], text: "你好" });
  await until(async () => (await api("/api/ask", { name: "cline" })).asking);
  await sleep(500);
  assert.equal(x.herdr.sent.length, 0);
  assert.equal(x.herdr.pressed, undefined);
  const { mark } = await api("/api/ask", { name: "cline" });
  await api("/api/answer", { name: "cline", key: "down", mark });
  assert.equal((await api("/api/ask", { name: "cline" })).asking, true, "an arrow key does not end the question");
  x.herdr.dialogs.cline.then = () => { x.herdr.terminals.cline.state = "idle"; };
  await api("/api/answer", { name: "cline", key: "enter", mark });
  await until(() => x.herdr.sent.length === 1); // the message that waited is delivered by itself
  await until(async () => !(await api("/api/ask", { name: "cline" })).asking);
});

test("換模型換到一半橋接器被重開：回來後接著開，用新的模型和原本的對話", async () => {
  const x = await boot({ agy: async () => {} });
  const { token } = await (await fetch(`${x.base}/api/bootstrap`)).json();
  const state = () => JSON.parse(readFileSync(join(x.dir, "data", "state.json"), "utf8"));
  x.herdr.close = (n) => { delete x.herdr.terminals[n]; return new Promise(() => {}); }; // the bridge ends right here
  fetch(`${x.base}/api/models/set`, { method: "POST", headers: { "x-chat-token": token }, body: JSON.stringify({ name: "agy", model: "lab/big-2", keep: true }) }).catch(() => {});
  await until(() => state().pending?.includes("agy"));
  await x.app.close();
  const y = await boot({ agy: async () => {} }, { dir: x.dir, offline: ["agy"] });
  await until(() => y.herdr.terminals.agy);
  assert.deepEqual(y.herdr.argvs, [["agy", "go", "-m", "lab/big-2", "-s", "s-agy"]]);
  await until(() => state().pending.length === 0 && !state().resume.agy);
  await y.app.close();
});

test("換新對話：舊的不再給它，指名回覆的那則例外；重開橋接器也記得", async (t) => {
  const got = [];
  const agents = { agy: ({ text, write }) => { got.push(text); write("", "收到"); }, hermes: ({ text, write }) => { got.push(text); write("", "好"); } };
  const { x, p, api } = await setup(t, agents);
  const { room } = await p.cmd({ do: "room.create", title: "新對話", members: ["agy", "hermes"] });
  const say = async (to, text, reply_to) => { const n = got.length; const r = await p.cmd({ do: "say", room, to: [to], text, reply_to }); await until(() => got.length === n + 1, 12000); await until(() => !x.app.router.busy[to]); return r.msg_id; };
  await say("agy", "暗號是企鵝"); const old = await say("agy", "第二件事是貓頭鷹");
  assert.deepEqual(await api("/api/renew", { name: "agy" }), { ok: true });
  assert.deepEqual(x.herdr.closed, ["agy"]);
  await until(() => x.herdr.terminals.agy && !p.seen.findLast((s) => s.topic === "chat/agents/agy/status").m.launching);
  assert.ok(!x.herdr.argvs[0].includes("-s"), "no old conversation");
  assert.ok(p.seen.some((s) => s.m.from === "system" && /agy 換了新對話/.test(s.m.body)));
  // nothing was said yet: another model must not bring the old conversation back
  await api("/api/models/set", { name: "agy", model: "lab/big-2", keep: true });
  await until(() => x.herdr.terminals.agy && !p.seen.findLast((s) => s.topic === "chat/agents/agy/status").m.launching);
  assert.ok(!x.herdr.argvs[1].includes("-s"));

  await say("agy", "現在知道什麼");
  assert.ok(!/企鵝|貓頭鷹/.test(got.at(-1)), "blank");
  assert.match(got.at(-1), /new or changed since you last read it/);
  await say("agy", "這則呢", old);
  assert.ok(got.at(-1).includes("貓頭鷹") && !got.at(-1).includes("企鵝"), "only the one the owner pointed at");
  assert.ok(!/現在知道什麼/.test(got.at(-1)), "that one it already knows");

  // one whose conversation goes by a name: a new name, kept over a restart
  assert.equal((await api("/api/renew", { name: "hermes" })).ok, true);
  await until(() => x.herdr.terminals.hermes && !p.seen.findLast((s) => s.topic === "chat/agents/hermes/status").m.launching);
  const name = x.herdr.argvs.at(-1).at(-1);
  assert.match(name, /^agents-chat-\d{14}$/);
  await say("hermes", "你好"); assert.ok(!got.at(-1).includes("企鵝"));
  const state = JSON.parse(readFileSync(join(x.dir, "data", "state.json"), "utf8"));
  assert.equal(state.talks.hermes, name); assert.ok(state.blank.agy);
  for (const bad of [{}, { name: "__proto__" }, { name: "nobody" }, { name: "codex" }]) assert.equal((await api("/api/renew", bad)).ok, false);
});

test("換新對話：忙的時候不換；終端關不掉就什麼都不變", async (t) => {
  let free; const wait = new Promise((r) => { free = r; });
  const { x, p, api } = await setup(t, { agy: async ({ write }) => { await wait; write("", "好"); } });
  const { room } = await p.cmd({ do: "room.create", title: "忙", members: ["agy"] });
  await p.cmd({ do: "say", room, to: ["agy"], text: "做事" });
  await until(() => x.herdr.sent.length === 1);
  assert.match((await api("/api/renew", { name: "agy" })).error, /正在忙/);
  free(); await until(() => !x.app.router.busy.agy);
  x.herdr.close = async () => { throw new Error("終端關不掉"); };
  assert.match((await api("/api/renew", { name: "agy" })).error, /關不掉/);
  assert.equal(JSON.parse(readFileSync(join(x.dir, "data", "state.json"), "utf8")).blank.agy, undefined);
});
