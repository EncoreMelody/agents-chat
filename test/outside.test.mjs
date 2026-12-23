import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, page, sleep, until } from "./fake.mjs";
import { ClaudeTalks, folderName } from "../server/outside.mjs";
import { CLIS } from "../server/models.mjs";

const A = "aaaaaaaa-1111-4111-8111-111111111111", B = "bbbbbbbb-1111-4111-8111-111111111111";
const line = (o) => `${JSON.stringify(o)}\n`;

test("讀 Claude 的存檔：標題、資料夾、大小，不讀整個大檔，也跳過程式自己跑的", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "agents-chat-out-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = "D:\\我的 船\\a_b", dir = join(root, folderName(cwd)); mkdirSync(dir);
  const usage = { input_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 5 };
  writeFileSync(join(dir, `${A}.jsonl`), line({ type: "user", cwd: "D:\\elsewhere" }) + line({ type: "user", cwd }) + line({ type: "ai-title", aiTitle: "自動" }) + "x".repeat(1200000) + "\n"
    + line({ type: "custom-title", customTitle: "修船" }) + line({ type: "ai-title", aiTitle: "自動二" }) + line({ type: "assistant", message: { usage } }) + line({ type: "assistant", isSidechain: true, message: { usage: { input_tokens: 9999 } } }) + '{"type":"assis');
  writeFileSync(join(dir, `${B}.jsonl`), line({ type: "user", cwd, entrypoint: "sdk-cli" })); writeFileSync(join(dir, "notes.txt"), "x");
  const c = new ClaudeTalks(root), [e, ...rest] = await c.list();
  assert.deepEqual([e.id, e.cwd, e.title, e.tokens, rest.length], [A, cwd, "修船", 100, 0]);
  appendFileSync(join(dir, `${A}.jsonl`), `\n${line({ type: "custom-title", customTitle: "改名" })}`); assert.equal((await c.find(A)).title, "改名");
  for (const bad of ["../../x", "", null, "cccccccc-1111-4111-8111-111111111111"]) assert.equal(await c.find(bad), null);
  assert.deepEqual(await new ClaudeTalks(join(root, "none")).list(), []);
});

test("Claude 的啟動參數：副本、接回、另一個資料夾", () => {
  const go = (v) => CLIS.claude.argv({ run: ["claude"], args: ["--x"], ...v });
  assert.deepEqual(go({ session: B, from: A, share: "W" }), ["claude", "--resume", A, "--fork-session", "--session-id", B, "--add-dir", "W", "--x"]);
  assert.deepEqual(go({ session: B }), ["claude", "--resume", B, "--x"]);
});

test("把群聊以外的對話接進房間：是副本、先用還沒說話的分身、可以搬家和移出", async (t) => {
  const got = [], disk = new Set([A, B]), ids = {}, cwds = {};
  const say = ({ text, write }) => { got.push(text); write("", "好"); };
  const x = await boot({ claude: say, "claude-2": say, "claude-3": say, "claude-4": say, agy: say }, { offline: ["claude-2", "claude-3", "claude-4"] });
  const root = { list: async () => [A, B].map((id) => ({ id, title: `標題 "${id[0]}"`, cwd: x.dir, last: "2026-01-01T00:00:00.000Z", tokens: 7 })), find: async (id) => (disk.has(id) ? { id, title: `標題 "${id[0]}"`, cwd: x.dir } : null) };
  const own = x.config.CLIS.claude, cli = x.config.CLIS.claude = { ...own }; t.after(() => { x.config.CLIS.claude = own; }); // codex uses the same one
  Object.assign(cli, { outside: root, has: async (id) => disk.has(id), session: (i) => i.session, argv: (v) => ["go", "-m", v.model, v.from ?? "-", v.session ?? "-", v.share ?? "-"] });
  const h = x.herdr, launch = h.launch.bind(h);
  h.launch = async (n, argv, cwd) => { await launch(n, argv); cwds[n] = cwd; ids[n] = argv[3] !== "-" ? argv[3] : argv[4] === "-" ? `new-${n}` : argv[4]; }; // like a label that still shows the original
  h.info = async (n) => ({ session: ids[n] ?? `s-${n}` });
  const p = await page(x.base); t.after(async () => { p.c.end(true); await x.app.close(); });
  const api = async (path, b = {}) => (await fetch(`${x.base}${path}`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify(b) })).json();
  const settled = (n) => until(async () => { const a = (await (await fetch(`${x.base}/api/bootstrap`)).json()).agents.find((q) => q.name === n); return a?.online && !a.launching; });
  const members = (r) => x.app.router.rooms[r].members;
  const talk = async (room, n, text) => { const k = got.length; await p.cmd({ do: "say", room, to: [n], text }); await until(() => got.length > k && !x.app.router.busy[n], 12000); };
  const { room: one } = await p.cmd({ do: "room.create", title: "一", members: ["agy"] }), { room: two } = await p.cmd({ do: "room.create", title: "二", members: ["agy"] });
  assert.equal((await api("/api/outside")).talks.length, 2);

  const count = () => Object.keys(x.app.router.rooms).length, k = count();
  for (const [b, e] of [[{ of: "agy", id: A, room: one }, /還不能接/], [{ of: "claude", id: "nope", room: one }, /找不到/], [{ of: "claude", id: A }, /要選一個房間/], [{ of: "claude", id: A, room: "x" }, /沒有這個房間/], [{ of: "claude", id: A, title: " " }, /不能空白/]]) assert.match((await api("/api/outside/attach", b)).error, e);
  assert.equal(count(), k); assert.ok(!x.config.MEMBERS["claude-2"], "nothing is left behind");

  const r = await api("/api/outside/attach", { of: "claude", id: A, room: one }); assert.equal(r.name, "claude-2"); await settled("claude-2");
  const [, , , , from, copy, share] = h.argvs.at(-1); // name, go, -m, model, from, session, share
  assert.equal(from, A); assert.match(copy, /^[0-9a-f-]{36}$/); assert.notEqual(copy, A); assert.equal(cwds["claude-2"], x.dir); assert.ok(share.endsWith("/ws"));
  await talk(one, "claude-2", "你好"); assert.match(got.at(-1), /you are a COPY of the conversation "標題 a "/);
  await talk(one, "claude-2", "再來"); assert.doesNotMatch(got.at(-1), /you are a COPY/);
  assert.deepEqual(x.app.sessions.list().map((e) => e.session), [copy], "the original is never in the list as ours");

  // to another room and out again
  assert.ok((await p.cmd({ do: "member.move", name: "claude-2", room: two })).ok); assert.deepEqual([members(one), members(two)], [["agy"], ["agy", "claude-2"]]);
  await p.cmd({ do: "room.kick", room: two, name: "agy" }); assert.ok((await p.cmd({ do: "room.kick", room: two, name: "claude-2" })).ok); assert.deepEqual(members(two), []); assert.ok(h.terminals["claude-2"]);
  await talk(two, "claude-2", "回來"); assert.deepEqual(members(two), ["claude-2"]);

  // reopened: the copy goes on, it is not copied again
  disk.add(copy); assert.equal((await api("/api/models/set", { name: "claude-2", model: "big", keep: true })).kept, true); await until(() => h.argvs.at(-1)[3] === "big"); await settled("claude-2");
  assert.deepEqual(h.argvs.at(-1).slice(4, 6), ["-", copy]);

  // a second session that never spoke is taken first; when all have spoken there is no room
  await p.cmd({ do: "member.add", of: "claude" }); await settled("claude-3"); await until(() => h.terminals["claude-3"]);
  const s = await api("/api/outside/attach", { of: "claude", id: B, title: "新的", confidential: true }); assert.equal(s.name, "claude-3"); await settled("claude-3");
  assert.equal(x.app.router.rooms[s.roomId].confidential, true); assert.equal(h.argvs.at(-1)[4], B);
  // not a word yet, and its model is changed: still the copy, made again under the same name
  const id3 = h.argvs.at(-1)[5]; await api("/api/models/set", { name: "claude-3", model: "big", keep: true }); await until(() => h.argvs.at(-1)[3] === "big" && h.argvs.at(-1)[0] === "claude-3"); assert.deepEqual(h.argvs.at(-1).slice(4, 6), [B, id3]);
  await settled("claude-3"); await p.cmd({ do: "member.add", of: "claude" }); await settled("claude-4"); await talk(one, "claude-4", "你好");
  assert.match((await api("/api/outside/attach", { of: "claude", id: A, room: one })).error, /都聊過了/);
  await sleep(50);
});
