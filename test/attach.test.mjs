import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boot, page, until, sleep } from "./fake.mjs";

async function start(t, agents = { agy: async () => {} }, options) {
  const x = await boot(agents, options);
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const ok = join(x.dir, "ok"); mkdirSync(join(ok, "sub"), { recursive: true });
  const { room } = await p.cmd({ do: "room.create", title: "附件", members: Object.keys(agents) });
  const post = async (path, body, headers = { "x-chat-token": p.token }) => { const r = await fetch(x.base + path, { method: "POST", headers, body }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const up = (name, body) => post(`/api/upload?room=${room}&name=${encodeURIComponent(name)}`, body);
  const api = (path, v) => post(path, JSON.stringify(v));
  return { x, p, ok, room, post, up, api, msgs: () => x.app.store.messages(room) };
}

test("roots that do not exist yet are ignored, uploads always work", async (t) => {
  const { up, api } = await start(t);
  const a = await up("報告.md", "# 你好");
  assert.equal(a.ok, true); assert.equal(a.file.kind, "md");
  assert.equal(readFileSync(a.file.path, "utf8"), "# 你好");
  assert.match((await up("報告.md", "x")).file.path, /報告 \(2\)\.md$/); // never overwrites
  assert.equal((await api("/api/content", { path: a.file.path })).text, "# 你好");
});

test("上傳：檔名、金鑰檔、大小、空檔、權杖", async (t) => {
  const { up, post, room, x } = await start(t);
  x.app.files.limits = { ...x.app.files.limits, maxMB: 0.001 };
  const f = await up("../../..\\evil<>.txt", "x");
  assert.ok(f.file.path.startsWith(`${x.config.WORKSPACE}/files/${room}/`.replaceAll("\\", "/")), f.file.path);
  for (const n of ["a.key", ".env", "credentials.json", "id_rsa", "x.pem"]) assert.match((await up(n, "k")).error, /金鑰/);
  assert.match((await up("big.bin", "x".repeat(3000))).error, /太大/);
  assert.match((await up("empty.txt", "")).error, /空的/);
  assert.equal((await post(`/api/upload?room=${room}&name=a.txt`, "x", {})).status, 403);
  assert.equal((await post("/api/upload?room=nope&name=a.txt", "x")).status, 400);
});

test("預覽只在允許的資料夾，票券不能往上層", async (t) => {
  const { x, ok, api } = await start(t);
  // the roots are read at start, so use the workspace, which always exists
  const root = join(x.config.WORKSPACE, "files");
  mkdirSync(join(root, "in", "deep"), { recursive: true });
  writeFileSync(join(root, "top.txt"), "top"); writeFileSync(join(root, "in", "a.html"), "<h1>a"); writeFileSync(join(root, "in", "deep", "b.css"), "b"); writeFileSync(join(root, "in", "x.key"), "secret");
  writeFileSync(join(x.dir, "outside.txt"), "no");
  symlinkSync(x.dir, join(root, "in", "link"), "junction");
  assert.match((await api("/api/open", { path: join(x.dir, "outside.txt") })).error, /範圍/);
  assert.match((await api("/api/open", { path: join(root, "in", "link", "outside.txt") })).error, /範圍/);
  assert.match((await api("/api/open", { path: join(root, "in", "x.key") })).error, /金鑰/);
  const f = await api("/api/open", { path: join(root, "in", "a.html") });
  const get = (p, headers = {}) => new Promise((done) => http.get({ host: "127.0.0.1", port: x.app.port, path: p, headers }, (r) => { let s = ""; r.on("data", (b) => { s += b; }); r.on("end", () => done({ code: r.statusCode, s, h: r.headers })); }));
  const page1 = await get(f.url);
  assert.equal(page1.code, 200);
  assert.match(page1.h["content-security-policy"], /^sandbox (?!.*allow-same-origin)/);
  assert.equal((await get(`${f.base}deep/b.css`)).code, 200);
  for (const bad of ["../top.txt", "..%2Ftop.txt", "%2e%2e/top.txt", "..%5Ctop.txt", "x.key", "link/outside.txt", "C:/Windows/win.ini", ""]) assert.equal((await get(f.base + bad)).code, 404, bad);
  assert.equal((await get("/view/nope/a.html")).code, 404);
  const part = await get(f.url, { Range: "bytes=1-2" });
  assert.equal(part.code, 206); assert.equal(part.s, "h1"); assert.equal(part.h["content-range"], "bytes 1-2/5");
  assert.equal((await get(f.url, { Range: "bytes=99-" })).code, 416);
  assert.equal((await get(f.url, { Host: "evil.example" })).code, 403);
  // a change is noticed
  const before = (await api(`/api/changed?ticket=${f.ticket}`)).mtime;
  utimesSync(join(root, "in", "deep", "b.css"), new Date(), new Date(Date.now() + 5000)); // a file the page loaded
  assert.ok((await api(`/api/changed?ticket=${f.ticket}`)).mtime > before);
  // open in Explorer: programs and scripts are never started
  writeFileSync(join(root, "in", "run.bat"), "x"); writeFileSync(join(root, "in", "a.docx"), "x");
  assert.match((await api("/api/reveal", { path: join(root, "in", "run.bat"), how: "app" })).error, /不從這裡開啟/);
  assert.equal((await api("/api/reveal", { path: join(root, "in", "run.bat"), how: "folder" })).ok, true);
  assert.equal((await api("/api/reveal", { path: join(root, "in", "a.docx"), how: "app" })).ok, true);
  assert.equal(x.shelled.length, 2);
  void ok;
});

test("附件交給代理；代理的 files: 和內文路徑都變成附件", async (t) => {
  let seen = null;
  const s = await start(t, { agy: async ({ text, reply, room, target }) => {
    seen = text;
    const made = join(s.x.config.WORKSPACE, "files", "結果 一.md"); writeFileSync(made, "# 完成");
    const chart = join(s.x.config.WORKSPACE, "files", "chart.png"); writeFileSync(chart, "png");
    writeFileSync(reply, `---\nroom: ${room}\nto: []\nreply_to: ${target}\nfiles: [${chart}, C:/nope/missing.txt]\n---\n做好了，在 ${made} 請看\n`);
  } });
  const { up, p, room, msgs } = s;
  const a = await up("規格.txt", "內容");
  const r = await p.cmd({ do: "say", room, to: ["agy"], text: "", files: [a.file.path] });
  assert.equal(r.ok, true, r.error);
  const mine = msgs().find((m) => m.from === "owner");
  assert.equal(mine.files[0].name, "規格.txt"); assert.match(mine.body, /請看附件/);
  const reply = await until(() => msgs().find((m) => m.from === "agy"));
  assert.ok(seen.includes(a.file.path), "the agent gets the path");
  assert.deepEqual(reply.files.map((f) => f.name).sort(), ["chart.png", "結果 一.md"]);
  await until(() => msgs().some((m) => m.from === "system" && /missing\.txt/.test(m.body)));
  assert.equal((await p.cmd({ do: "say", room, to: [], text: "x", files: ["C:/Windows/win.ini"] })).ok, false);
  assert.equal((await p.cmd({ do: "say", room, to: [], text: "x", files: "abc" })).ok, false);
  assert.equal((await p.cmd({ do: "say", room, to: [], text: "x", files: Array(11).fill(a.file.path) })).ok, false);
});

test("派工帶附件，交卷時附上做出來的檔案", async (t) => {
  const { up, p, room, x, msgs } = await start(t);
  const a = await up("圖.png", "png");
  const { task, ok, error } = await p.cmd({ do: "task", room, to: "agy", title: "整理", text: "看圖", files: [a.file.path] });
  assert.equal(ok, true, error);
  const dir = join(x.config.WORKSPACE, "tasks", task);
  assert.ok(readFileSync(join(dir, "TASK.md"), "utf8").includes(a.file.path));
  writeFileSync(join(dir, "說明.md"), "# 說明"); await sleep(50);
  writeFileSync(join(dir, "RESULT.md"), "好了\nSTATUS: done\nOUTPUT: 說明.md\nNOTES: none\n");
  const m = await until(() => msgs().find((y) => y.type === "result"));
  assert.ok(m.files.some((f) => f.name === "說明.md"));
});

test("表格、文字、看不懂的檔案", async (t) => {
  const { up, api } = await start(t);
  const c = await up("a.csv", "x,y\n1,\"a,b\"\n");
  assert.deepEqual((await api("/api/content", { path: c.file.path })).sheets[0].rows, [["x", "y"], ["1", "a,b"]]);
  const b = await up("a.class", Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 0x34]));
  assert.match((await api("/api/content", { path: b.file.path })).error, /沒辦法預覽/);
  assert.equal((await api("/api/content", {})).status, 400);
});
