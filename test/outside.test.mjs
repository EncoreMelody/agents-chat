import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, page, sleep, until } from "./fake.mjs";
import { AgyTalks, ClaudeTalks, ClineTalks, OpencodeTalks, agyTurns, folderName, turns } from "../server/outside.mjs";
import { forkSession } from "../server/acp.mjs";
import { CLIS, Models } from "../server/models.mjs";
import { Herdr } from "../server/herdr.mjs";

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
  const run = join(root, "run"), r = new ClaudeTalks(root, run); assert.equal(await r.isOpen(A), false); mkdirSync(run);
  writeFileSync(join(run, "1.json"), "{half"); writeFileSync(join(run, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: A })); writeFileSync(join(run, "2.json"), JSON.stringify({ pid: 99999999, sessionId: B }));
  assert.deepEqual([await r.isOpen(A), await r.isOpen(B)], [true, false], "one that ended does not count");
});

test("Claude 的啟動參數：副本、接回、另一個資料夾", () => {
  const go = (v) => CLIS.claude.argv({ run: ["claude"], args: ["--x"], ...v });
  assert.deepEqual(go({ session: B, from: A, share: "W" }), ["claude", "--resume", A, "--fork-session", "--session-id", B, "--add-dir", "W", "--x"]);
  assert.deepEqual(go({ session: B }), ["claude", "--resume", B, "--x"]);
});

const temp = (t) => { const d = mkdtempSync(join(tmpdir(), "agents-chat-out-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const fill = (path, sql, rows) => { const db = new DatabaseSync(path); db.exec(sql); for (const [q, ...a] of rows) db.prepare(q).run(...a); db.close(); };

test("讀 agy、opencode、cline 的存檔", async (t) => {
  const d = temp(t), add = "insert into conversation_summaries values (?,?,?,?,?,?,?,?)", at = "2026-12-23 15:22:20.8985583+00:00";
  fill(join(d, "conversation_summaries.db"), "create table conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris, project_id, parent_conversation_id)", [
    [add, "conv-aaaa", "", "<hc from=\"t1\">修 船</hc> 吧", 9, at, '["file:///D:/a%20b","file:///D:/%E8%88%B9"]', "p-1", ""], [add, "conv-bbbb", "", "一次性的工作", 2, at, '["file:///D:/a"]', "default-cli-project", ""],
    [add, "conv-cccc", "子代理", "", 9, at, '["file:///D:/a"]', "", "conv-aaaa"], [add, "conv-dddd", "沒有資料夾", "", 9, at, "", "", ""]]);
  const agy = new AgyTalks(d);
  assert.deepEqual(await agy.list(), [{ id: "conv-aaaa", title: "修 船 吧", cwd: "D:\\a b", dirs: ["D:\\船"], project: "p-1", steps: 9, last: "2026-12-23T15:22:20.898Z" }]);
  assert.equal((await agy.find("conv-bbbb")).project, null); assert.equal(await agy.find("conv-none"), null); assert.equal(await agy.find("' or 1=1"), null);

  fill(join(d, "oc.db"), "create table session_v2 (id, title, directory, time_updated, parent_id, time_archived)", [["insert into session_v2 values ('ses_aaaa','船','D:/a',1000,null,null)"], ["insert into session_v2 values ('ses_bbbb','收起來的','D:/a',1000,null,5)"]]);
  assert.deepEqual(await new OpencodeTalks(join(d, "oc.db")).list(), [{ id: "ses_aaaa", title: "船", cwd: "D:/a", last: "1970-01-01T00:00:01.000Z" }]);
  assert.deepEqual(await new OpencodeTalks(join(d, "none.db")).list(), []);

  mkdirSync(join(d, "db")); const id = "1798039640851_hjik2", dir = join(d, "sessions", id); mkdirSync(dir, { recursive: true });
  fill(join(d, "db", "sessions.db"), "create table sessions (session_id, cwd, prompt, metadata_json, updated_at, is_subagent)", [["insert into sessions values (?,?,?,?,?,0)", id, "D:\\a", '<user_input mode="act">你好</user_input>', "{}", "2026-12-23T00:00:00.000Z"]]);
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ session_id: id })); writeFileSync(join(dir, `${id}.messages.json`), JSON.stringify({ sessionId: id, messages: ["船"] }));
  const cline = new ClineTalks(d); assert.equal((await cline.list())[0].title, "你好");
  const to = await cline.copy(id); assert.ok(await cline.has(to)); assert.match(to, /^\d+_[a-z0-9]{5}$/);
  assert.deepEqual(JSON.parse(readFileSync(join(d, "sessions", to, `${to}.messages.json`), "utf8")), { sessionId: to, messages: ["船"] }); assert.equal(JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8")).session_id, id);
  writeFileSync(join(dir, `${id}.messages.json`), '{"half'); await assert.rejects(cline.copy(id)); assert.equal(readdirSync(join(d, "sessions")).length, 2, "no broken copy stays");
  await assert.rejects(cline.copy("../../x"), /找不到/); assert.ok(existsSync(dir));
});

test("向 agy 要副本：給資料夾、收編號，出錯和沒回應都會說", async (t) => {
  const d = temp(t), f = join(d, "fake.mjs");
  writeFileSync(f, `import { createInterface } from "node:readline"; const how = process.argv[2]; if (how === "dies") process.exit(1);
createInterface({ input: process.stdin }).on("line", (l) => { const m = JSON.parse(l); if (how === "silent") return; const say = (v) => console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...v }));
  if (m.method === "initialize") { console.log("noise"); console.log(JSON.stringify({ method: "news" })); return say({ result: {} }); }
  how === "error" ? say({ error: { code: 1, message: "nope" } }) : say({ result: { sessionId: ["copy", m.params.sessionId, m.params.cwd === ${JSON.stringify(d)}, ...(m.params.additionalDirectories ?? [])].join("|") } }); });`);
  const go = (how, more) => forkSession({ run: [process.execPath, f, how], id: "x1", cwd: d, ...more });
  assert.equal(await go("ok", { dirs: ["D:/b"] }), "copy|x1|true|D:/b"); assert.equal(await go("ok"), "copy|x1|true");
  await assert.rejects(go("error"), /nope/); await assert.rejects(go("dies"), /結束/); await assert.rejects(go("silent", { waitMs: 300 }), /沒有回應/); await assert.rejects(forkSession({ run: [join(d, "none.exe")], id: "x", cwd: d }));
});

test("agy、opencode、cline 的啟動參數和副本", async (t) => {
  const go = (k, v) => CLIS[k].argv({ run: [k], args: [], ...v });
  assert.deepEqual(go("agy", { session: "c", dirs: ["D:/b"], share: "W", project: "p" }), ["agy", "--conversation", "c", "--project", "p", "--add-dir", "D:/b", "--add-dir", "W"]);
  assert.deepEqual(go("agy", { session: "c" }), ["agy", "--conversation", "c"]);
  const d = temp(t); CLIS.opencode.prepare({ model: "m", cwd: d, share: "W" }); assert.deepEqual(readdirSync(d), [], "nothing is written into a folder of the owner");
  CLIS.opencode.prepare({ model: "m", cwd: d }); assert.deepEqual(readdirSync(d), ["opencode.json"]);
  await assert.rejects(CLIS.opencode.copy({ id: "ses_a & calc" }), /格式不對/);

  const x = await boot({ agy: () => {}, "agy-2": ({ write }) => write("", "好") }, { offline: ["agy-2"] }), own = x.config.CLIS.agy; let fails = true;
  const talk = { id: A, title: "船", cwd: x.dir, dirs: [d, "D:/gone-for-good"], project: "p-1", last: "2026-01-01T00:00:00.000Z" };
  const cli = x.config.CLIS.agy = { ...own, has: undefined, outside: { list: async () => [talk], find: async (id) => (id === A ? talk : null) }, copy: async () => { if (fails) throw new Error("壞了"); return "copy-of-a"; }, argv: (v) => ["go", "-m", v.model, v.from ?? "-", v.session, v.share, v.project, ...(v.dirs ?? [])] };
  const p = await page(x.base); t.after(async () => { x.config.CLIS.agy = own; p.c.end(true); await x.app.close(); });
  const attach = async () => (await fetch(`${x.base}/api/outside/attach`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify({ of: "agy", id: A, title: "甲板" }) })).json();
  assert.match((await attach()).error, /做不出副本：壞了/); assert.equal(Object.keys(x.app.router.rooms).length, 0); assert.ok(!x.config.MEMBERS["agy-2"]);
  fails = false; assert.equal((await attach()).name, "agy-2"); await until(() => x.herdr.argvs?.length); assert.ok(cli);
  const v = x.herdr.argvs[0]; assert.deepEqual([v[4], v[5], v[7], v[8], v.length], ["-", "copy-of-a", "p-1", d, 9]);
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

  // the owner chooses: the conversation itself, but not while it is open somewhere else
  let open = true; root.isOpen = async () => open;
  assert.equal((await api("/api/outside")).talks.find((e) => e.id === B).open, true);
  const n0 = count(); assert.match((await api("/api/outside/attach", { of: "claude", id: B, title: "搬", go: true })).error, /不在 Herdr 的終端裡/); assert.equal(count(), n0); assert.ok(!x.config.MEMBERS["claude-3"]);
  open = false; const g = await api("/api/outside/attach", { of: "claude", id: B, title: "搬", go: true }); assert.equal(g.name, "claude-3"); await settled("claude-3");
  assert.deepEqual(h.argvs.at(-1).slice(4, 6), ["-", B]); assert.equal(cwds["claude-3"], x.dir);
  assert.ok(!(await api("/api/outside")).talks.some((e) => e.id === B)); assert.match((await api("/api/outside/attach", { of: "claude", id: B, title: "再搬", go: true })).error, /已經在群聊裡/);
  await talk(g.roomId, "claude-3", "你好"); assert.doesNotMatch(got.at(-1), /you are a COPY/);
  const no = x.app.sessions.list().find((e) => e.session === B).no; await p.cmd({ do: "member.remove", name: "claude-3" }); await until(() => !x.config.MEMBERS["claude-3"]);
  open = true; assert.match((await api("/api/sessions/resume", { no })).error, /不在 Herdr 的終端裡/); open = false;

  // a second session that never spoke is taken first, but not out of a room the owner put it in; when all have spoken there is no room
  await p.cmd({ do: "member.add", of: "claude" }); await settled("claude-3"); await until(() => h.terminals["claude-3"]);
  await p.cmd({ do: "room.members", room: two, members: ["claude-2", "claude-3"] });
  assert.equal((await api("/api/outside/attach", { of: "claude", id: B, room: one })).name, "claude-4"); await settled("claude-4"); assert.deepEqual(members(two), ["claude-2", "claude-3"]);
  await p.cmd({ do: "member.remove", name: "claude-4" }); await until(() => !x.config.MEMBERS["claude-4"]); await p.cmd({ do: "room.kick", room: two, name: "claude-3" });
  const s = await api("/api/outside/attach", { of: "claude", id: B, title: "新的", confidential: true }); assert.equal(s.name, "claude-3"); await settled("claude-3");
  assert.equal(x.app.router.rooms[s.roomId].confidential, true); assert.equal(h.argvs.at(-1)[4], B);
  // not a word yet, and its model is changed: still the copy, made again under the same name
  const id3 = h.argvs.at(-1)[5]; await api("/api/models/set", { name: "claude-3", model: "big", keep: true }); await until(() => h.argvs.at(-1)[3] === "big" && h.argvs.at(-1)[0] === "claude-3"); assert.deepEqual(h.argvs.at(-1).slice(4, 6), [B, id3]);
  await settled("claude-3"); await p.cmd({ do: "member.add", of: "claude" }); await settled("claude-4"); await talk(one, "claude-4", "你好");
  assert.match((await api("/api/outside/attach", { of: "claude", id: A, room: one })).error, /都聊過了/);
  await sleep(50);
});

const human = { origin: { kind: "human" } };
const typed = (text) => line({ type: "user", ...human, message: { content: text } });
const answer = (text, stop_reason = "end_turn") => line({ type: "assistant", message: { stop_reason, content: [{ type: "text", text }] } });

test("從 Claude 的存檔挑出終端裡說的話，群聊送進去的不重複", () => {
  const said = (s, st) => turns(s, st).said.map((m) => `${m.from}:${m.body}`);
  assert.deepEqual(said(typed("你好<system-reminder>x</system-reminder>") + answer("看一下", "tool_use") + line({ type: "user", message: { content: [{ type: "tool_result", content: "r" }] } })
    + line({ type: "attachment", attachment: { type: "queued_command", prompt: "等等", ...human } }) + answer("好了")), ["owner:你好", "owner:等等", "agent:好了"]);
  assert.deepEqual(said(typed("agents-chat bridge: new chat messages. Read x") + answer("已回覆")), []);
  assert.deepEqual(said(typed('<hc from="t1">做事</hc>') + answer("做了")), []); assert.deepEqual(said(typed("<command-name>/model</command-name>")), []);
  assert.deepEqual(said(line({ type: "user", origin: { kind: "task-notification" }, message: { content: "<task-notification>" } }) + answer("跑完了")), ["agent:跑完了"]);
  assert.deepEqual(said(line({ type: "user", isMeta: true, ...human, message: { content: "x" } }) + "{half"), []);
  const st = turns(typed("agents-chat bridge: new chat messages. Read x")).state; assert.deepEqual(said(answer("已回覆"), st), [], "the turn may span two reads");
});

test("只讀新的整行", async (t) => {
  const root = temp(t), dir = join(root, "d"); mkdirSync(dir); const f = join(dir, `${A}.jsonl`), c = new ClaudeTalks(root); writeFileSync(f, typed("舊的"));
  const { at, said } = await c.since(A); assert.deepEqual(said, []);
  appendFileSync(f, typed("新的") + '{"type":"us'); const v = await c.since(A, at); assert.deepEqual(v.said, [{ from: "owner", body: "新的" }]);
  assert.deepEqual((await c.since(A, v.at, v.state)).said, []); assert.equal((await c.since(A, v.at)).at, v.at); assert.deepEqual((await c.since("../x", 5)).said, []);
});

test("主人的終端：只送給同一個程式，永遠不關", async () => {
  const calls = [], term = { address: "t9", state: "live", created_ms: 5, foreground: { pid: 77 }, status: { state: "idle" }, turn: 3 };
  const exec = async (_, a) => { calls.push(a.join(" ")); if (a[0] === "ls") return JSON.stringify({ terminals: [{ address: "t9", name: null, state: "live" }, { address: "t1", name: "chat-agy", state: "dead" }] }); return a[0] === "get" ? JSON.stringify(term) : "{}"; };
  const h = new Herdr({ hc: "hc", exec, nudgeMs: 1 });
  assert.equal(await h.find((i) => i.foreground.pid === 1), null); const l = await h.find((i) => i.foreground.pid === 77); assert.deepEqual(l, { address: "t9", pid: 77, created: 5 });
  h.link("claude-2", l); await h.refresh(); assert.equal(h.terminals["claude-2"].linked, true); assert.equal(h.terminals["claude-2"].turn, 3);
  await h.send("claude-2", "嗨"); assert.ok(calls.includes("send --json t9 嗨"));
  await assert.rejects(h.close("claude-2"), /不會關它/);
  calls.length = 0; term.foreground.pid = 78; await assert.rejects(h.send("claude-2", "rm x"), /不是原本/); await assert.rejects(h.keys("claude-2", "enter"), /不是原本/); await h.refresh(); assert.equal(h.terminals["claude-2"], undefined);
  assert.ok(!calls.some((c) => /^(send|keys|kill|rm)/.test(c)), "nothing is typed into the shell");
});

test("繼續還開著的對話：接上那個終端，雙向同步，中斷連線不關終端", async (t) => {
  const got = [], say = ({ text, write }) => { got.push(text); write("", "收到"); };
  const x = await boot({ claude: say, agy: say, "claude-2": say }, { offline: ["claude-2"] }), h = x.herdr;
  const own = x.config.CLIS.claude, news = []; let at = 10;
  x.config.CLIS.claude = { ...own, session: (i) => i.session, outside: { list: async () => [{ id: A, title: "修船", cwd: x.dir, last: "2026-01-01T00:00:00.000Z" }], find: async (id) => (id === A ? { id: A, title: "修船", cwd: x.dir } : null), isOpen: async () => true, pid: async () => 77,
    since: async (id, from) => { if (from == null) return { at, said: [], state: {} }; const said = news.splice(0); at += said.length; return { at, said, state: {} }; } } };
  h.own = { address: "t9", pid: 77, info: { foreground: { pid: 77 } } };
  const p = await page(x.base); t.after(async () => { x.config.CLIS.claude = own; p.c.end(true); await x.app.close(); });
  const api = async (path, b = {}) => (await fetch(`${x.base}${path}`, { method: "POST", headers: { "x-chat-token": p.token }, body: JSON.stringify(b) })).json();
  const said = (room) => p.seen.filter((s) => s.topic === `chat/rooms/${room}/messages`).map((s) => s.m);
  const { room } = await p.cmd({ do: "room.create", title: "一", members: ["agy"] });
  const cli = x.config.CLIS.claude.outside; cli.current = async () => B; const find = cli.find; cli.find = async (id) => (id === B ? { id: B, title: null, cwd: x.dir, last: "2026-01-01T00:00:00.000Z" } : find(id));
  assert.deepEqual((await api("/api/outside")).talks.map((e) => [e.id, e.open]).sort(), [[A, true], [B, true]], "an open one is listed even if the list leaves it out"); delete cli.current;
  const r = await api("/api/outside/attach", { of: "claude", id: A, room, go: true }); assert.deepEqual([r.name, r.linked], ["claude-2", true]); assert.equal(h.argvs, undefined, "no program is started");
  await p.cmd({ do: "say", room, to: ["claude-2"], text: "你好" }); await until(() => got.length === 1 && !x.app.router.busy["claude-2"], 12000); assert.match(got[0], /connected this terminal/);
  news.push({ from: "owner", body: "終端打的 @agy" }, { from: "agent", body: "終端答的" });
  await until(() => said(room).filter((m) => m.via === "terminal").length === 2); const v = said(room).filter((m) => m.via === "terminal");
  assert.deepEqual(v.map((m) => [m.from, m.body, m.mentions?.length ?? 0]), [["owner", "終端打的 @agy", 0], ["claude-2", "終端答的", 0]]); await sleep(400); assert.equal(got.length, 1, "nobody is woken");
  assert.match((await api("/api/models/set", { name: "claude-2", model: "big", keep: true })).error, /你自己的終端/);
  // /clear in the terminal: another conversation, that gets its name with its first answer
  const name = async () => (await (await fetch(`${x.base}/api/bootstrap`)).json()).agents.find((a) => a.name === "claude-2").linked; assert.equal(await name(), "修船");
  h.terminals["claude-2"].info = { foreground: { pid: 77 } }; cli.current = async () => B; await until(async () => (await name()) === "新對話");
  cli.find = async (id) => ({ id, title: "造新船", cwd: x.dir }); news.push({ from: "agent", body: "好的" }); await until(async () => (await name()) === "造新船"); cli.find = find; delete cli.current; delete h.terminals["claude-2"].info;
  h.terminals["claude-2"].state = "working"; assert.ok((await p.cmd({ do: "member.remove", name: "claude-2" })).ok); assert.equal(h.closed, undefined); assert.ok(!x.config.MEMBERS["claude-2"]);
  // back again from the list, and then its program ends
  const again = await api("/api/sessions/resume", { no: x.app.sessions.list().find((e) => e.session === A).no }); assert.equal(again.linked, true, JSON.stringify(again));
  h.unlink("claude-2"); await until(() => said(room).some((m) => /終端關掉了/.test(m.body)), 15000); assert.equal(h.argvs, undefined);
});

test("agy 終端裡說的話", () => {
  const u = (x) => line({ type: "USER_INPUT", content: `<USER_REQUEST>\n${x}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n時間\n</ADDITIONAL_METADATA>` }), a = (content, tool_calls) => line({ type: "PLANNER_RESPONSE", status: "DONE", content, tool_calls });
  const said = (s) => agyTurns(s).said.map((m) => `${m.from}:${m.body}`), news = line({ type: "SYSTEM_MESSAGE", content: "x" });
  assert.deepEqual(said(u("你好") + a("先看", [{}]) + line({ type: "GENERIC", content: "檔案" }) + a("好了")), ["owner:你好", "agent:好了"]);
  const chat = u('<hc from="t1 agents-chat">agents-chat bridge: new chat messages. Read x</hc>');
  assert.deepEqual(said(chat + news + a("已回報")), [], "news in the middle of a turn of the chat"); assert.deepEqual(said(chat + a("已回報") + news + a("背景跑完了")), ["agent:背景跑完了"]);
});

test("opencode：等它寫完才算，內容放在哪一種表都讀得到；用視窗標題認終端", async (t) => {
  const d = temp(t), f = join(d, "oc.db"), m = "insert into session_message values (?,?,?,?,?)", j = JSON.stringify;
  fill(f, "create table session_v2 (id, title, directory, time_updated, parent_id, time_archived); create table session_message (id, session_id, type, seq, data); create table session_part (message_id, ordinal, type, data)", [
    ["insert into session_v2 values ('ses_a','修船計畫','D:/a',1,null,null),('ses_b','一樣','D:/a',1,null,null),('ses_c','一樣','D:/a',1,null,null)"],
    [m, "1", "ses_a", "user", 1, j({ text: "你好" })], [m, "2", "ses_a", "assistant", 2, j({ time: { completed: 1 }, finish: "tool-calls", content: [{ type: "text", text: "先看" }] })],
    [m, "3", "ses_a", "assistant", 5, j({ time: { completed: 1 }, finish: "stop", content: [] })], ["insert into session_part values ('3',0,'reasoning',?),('3',1,'text',?)", j({ text: "想" }), j({ text: "好了" })],
    [m, "4", "ses_a", "user", 6, j({ text: "再來" })], [m, "5", "ses_a", "assistant", 7, j({ time: {}, content: [] })]]);
  const o = new OpencodeTalks(f); assert.equal((await o.since("ses_a")).at, 6);
  const v = await o.since("ses_a", 0); assert.deepEqual(v.said.map((x) => x.body), ["你好", "好了", "再來"]); assert.equal(v.at, 6);
  fill(f, "", [["update session_message set data = ? where id = '5'", j({ time: { completed: 1 }, finish: "stop", content: [{ type: "text", text: "完成" }] })]]);
  assert.deepEqual((await o.since("ses_a", v.at, v.state)).said, [{ from: "agent", body: "完成" }]);
  const at = (title, cwd = "D:\\a") => o.inTerminal({ title, cwd, foreground: { argv: ["C:/x/opencode.exe"] } }); assert.equal(await o.inTerminal({ title: "OC | 修船計畫", cwd: "D:/a", foreground: { argv: ["pwsh.exe"] } }), null); assert.deepEqual([await at("OC | 修船計畫"), await at("OC | 修船..."), await at("OC | 一樣"), await at("OpenCode"), await at("OC | 修船計畫", "D:/b")], ["ses_a", "ses_a", null, null, null]);
});

test("cline：每次整個重寫的存檔只取新的；認終端時不猜", async (t) => {
  const d = temp(t), id = "1_aaaaa", dir = join(d, "sessions", id); mkdirSync(dir, { recursive: true }); mkdirSync(join(d, "db"));
  const f = join(dir, `${id}.messages.json`), tx = (text) => [{ type: "text", text }], l = [{ role: "user", ts: 1, content: tx('<user_input mode="act">你好</user_input>') }, { role: "assistant", ts: 2, content: [...tx("先看"), { type: "tool_use" }] }, { role: "user", ts: 3, content: [{ type: "tool_result" }] }, { role: "assistant", ts: 4, content: tx("好了") }];
  const save = () => writeFileSync(f, JSON.stringify({ messages: l })), c = new ClineTalks(d); save();
  assert.deepEqual((await c.since(id)).said, []); const v = await c.since(id, 0); assert.deepEqual(v.said.map((x) => x.body), ["你好", "好了"]);
  await sleep(20); l.push({ role: "user", ts: 5, content: tx("[SYSTEM] x") }, { role: "assistant", ts: 6, content: tx("又好了") }); save(); assert.deepEqual((await c.since(id, v.at, v.state)).said, [{ from: "agent", body: "又好了" }]);
  await sleep(20); writeFileSync(f, '{"mess'); assert.equal((await c.since(id, 4, {})).at, 4, "half written: look again");
  const db = join(d, "db", "sessions.db"), add = "insert into sessions values (?, 'D:\\a', 1, 0, null, '2026-12-24T00:00:00.000Z', 'running')", info = { cwd: "D:/a", created_ms: Date.parse("2026-12-23"), foreground: { argv: ["node", "C:/x/cline"] } };
  fill(db, "create table sessions (session_id, cwd, interactive, is_subagent, ended_at, started_at, status)", [[add, id]]); assert.equal(await c.state(id), "working"); assert.equal(await c.inTerminal({ ...info, foreground: { argv: ["pwsh.exe"] } }), null); assert.equal(await c.inTerminal(info), id); assert.equal(await c.inTerminal({ ...info, foreground: { argv: ["cline", "--id", "1_x"] } }), "1_x");
  fill(db, "", [[add, "1_bbbbb"]]); assert.equal(await c.inTerminal(info), null);
  const m = new Models({ members: { cline: { cli: "cline" } } }); assert.equal(await m.inside("cline", { ...info, status: { app: "opencode" } }), null, "another program in this folder");
});
