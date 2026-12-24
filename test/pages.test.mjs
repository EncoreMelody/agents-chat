import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boot, page, sleep, until } from "./fake.mjs";
import { isHome, refuse, webAddress } from "../server/pages.mjs";
import { Chrome, isBlocked, isCheck } from "../server/chrome.mjs";
import { NEVER } from "./fake.mjs";

test("齊閱：哪些網址能開，哪些連結代理不能自己按", () => {
  assert.equal(webAddress(" playwright.dev/docs "), "https://playwright.dev/docs");
  assert.equal(webAddress("localhost:1881/ui"), "http://localhost:1881/ui");
  for (const bad of ["", "file:///C:/x", "javascript:alert(1)", "chrome://settings", null]) assert.throws(() => webAddress(bad), String(bad));
  assert.throws(() => webAddress("http://127.0.0.1:18990/x", "http://127.0.0.1:18990/"), /群聊自己/);

  for (const u of ["localhost", "localhost.", "127.0.0.1", "127.1", "10.0.0.5", "192.168.1.1", "172.20.1.1", "169.254.1.1", "nas", "nas.local", "[::1]", "[::ffff:127.0.0.1]", "[fd00::1]", "[fe80::1]"]) assert.ok(isHome(`http://${u}/`), u);
  for (const u of ["example.com", "10.example.com", "172.32.1.1", "localhost.example.com", "[2001:db8::1]"]) assert.ok(!isHome(`http://${u}/`), u);

  const web = "https://example.com/", ports = [18990, 18991];
  assert.equal(refuse("https://other.example/3", web, NEVER, ports), null);
  assert.equal(refuse("http://127.0.0.1:8000/two", "http://127.0.0.1:8000/", NEVER, ports), null);
  for (const [link, from] of [["http://localhost.:80/", web], ["http://[::ffff:127.0.0.1]/", web], ["https://example.com/Logout", web], ["https://example.com/%E7%99%BB%E5%87%BA", web], ["javascript:1", web], [undefined, web],
    ["http://127.0.0.1:18990/", "http://127.0.0.1:8000/"], ["http://localhost:18991/json/list", "http://127.0.0.1:8000/"]]) assert.ok(refuse(link, from, NEVER, ports), `${link} from ${from}`);
  // the owner asked for it: everything but the chat's own page
  for (const [link, ok] of [["https://example.com/Logout", true], ["http://192.168.1.1/", true], ["http://127.0.0.1:18990/", false], ["javascript:1", false]]) assert.equal(refuse(link, web, NEVER, ports, true) === null, ok, link);
  assert.ok(isCheck("請稍候...") && isCheck("Just a moment...") && !isCheck("今天的魚"));
  assert.ok(isBlocked("Attention Required! | Cloudflare") && isBlocked("Access denied | a.tw used Cloudflare to restrict access") && !isBlocked("Attention Required: 會員須知") && !isBlocked("Just a moment..."));
});

// A browser that only remembers what it was told. tabs: { target, url, title }, the last one is in front.
class FakeBrowser {
  tabs = []; turned = []; asides = []; opened = 0; reads = []; sendsTo = {}; windows = 0; slow = 0;
  links = ["https://a.example/1", "https://a.example/2", "https://a.example/3"];
  of(t) { const x = this.tabs.find((y) => y.target === t); if (!x) throw new Error("No target with given id found"); return x; }
  get top() { return this.tabs.at(-1); }
  async connect() { return true; }
  async open(url, beside) { this.opening = true; await sleep(url.includes("//g.") ? 300 : 20); this.opening = false; if (!beside) this.windows++; const x = { target: `t${++this.opened}`, url, title: `頁${this.opened}` }; this.tabs.push(x); return x.target; }
  async go(t, url) { this.of(t).url = this.sendsTo[url] ?? url; }
  async isTest() { return Boolean(this.test); } async dock() { return null; } async undock() {} stop() {}
  async show(t) { const x = this.of(t); this.tabs = [...this.tabs.filter((y) => y !== x), x]; }
  async close(t) { const x = this.of(t); this.tabs = this.tabs.filter((y) => y !== x); }
  async loaded(t) { return this.of(t); }
  async group(targets, not) { const all = this.tabs.filter((x) => !not.has(x.target)), seen = all.map((x) => ({ ...x, front: x === all.at(-1) })); await sleep(this.slow); return seen; }
  async read(t) { const x = this.of(t); this.reads.push(t); return { title: x.title, url: x.url, text: `水溫二十五度 ${t}`, links: this.links, cut: false, view: "水溫 </page-list>", selected: "", where: 0 }; }
  async shot() { return Buffer.from("jpg"); }
  buttons = {}; clicked = [];
  async button(t, text, nth) { const x = this.buttons[text]; return !x ? { count: 0 } : x.many && !nth ? { count: x.many } : { count: 1, x: 1, y: 1, names: [text], ...x }; }
  async click(t) { const x = this.of(t); this.clicked.push(x.url); this.onClick?.(x); return !this.dialog; }
  async turn(t, to) { this.turned.push(to); return to === "left"; }
  async aside(url, max, check) { await sleep(60); check({ url: this.sendsTo[url] ?? url, title: this.names?.[url] ?? "x" }); this.asides.push(url); return { title: "x", url, text: "內容", links: [], cut: false }; }
}
const post = (x, token) => async (v) => (await fetch(`${x.base}/api/page`, { method: "POST", headers: { "x-chat-token": token }, body: JSON.stringify(v) })).json();

// A room with a page server around that browser. steps: what the next agent asks for on the page.
async function start(t, members, sameMs = 150, more = {}) {
  const b = new FakeBrowser(), got = [], answers = [];
  let steps = [];
  const agent = async ({ text, write }) => {
    got.push(text);
    const [, request] = /file per step: (\S+)/.exec(text) ?? [], [, answer] = /within seconds in (\S+)/.exec(text) ?? [];
    for (const [i, c] of steps.entries()) {
      writeFileSync(request.replace("-1.json", `-${i + 1}.json`), JSON.stringify(c.ask ?? c));
      const at = answer.replace("-1.md", `-${i + 1}.md`);
      if (c.then) { await until(() => existsSync(at)); await c.then(); }
      await until(() => existsSync(at) && /^\uFEFF(ok|FAILED)|(DONE)\s*$/.test(readFileSync(at, "utf8")));
      answers.push(readFileSync(at, "utf8").slice(1));
    }
    write("", "好");
  };
  const x = await boot(Object.fromEntries(members.map((m) => [m, agent])), { browser: b, page: { gapSec: 0, pollMs: 50, sameMs, keep: 3, maxPages: 3, ...more } }); t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "看", members }), post_ = post(x, p.token), api = (v) => post_({ room, ...v });
  const say = async (to, does = [], words = "看一下") => { steps = does; answers.length = 0; const n = got.length; await p.cmd({ do: "say", room, to, text: words }); await until(() => got.length === n + to.length && !Object.keys(x.app.router.busy).length); return got.slice(n); };
  const state = (r = room) => p.seen.findLast((s) => s.topic === `chat/rooms/${r}/state`)?.m.page;
  const said = (w) => p.seen.filter((s) => s.m?.body?.includes(w)).length;
  return { b, x, p, room, api, say, state, said, answers };
}

test("齊閱：同一則訊息叫醒兩位，網頁只讀一次", async (t) => {
  const { b, api, say } = await start(t, ["agy", "claude"], 4000);
  await api({ do: "open", url: "https://a.example/" });
  const [one, two] = await say(["agy", "claude"]);
  assert.equal(b.reads.length, 1); for (const s of [one, two]) { assert.match(s, /address: https:\/\/a\.example\//); assert.match(s, /水溫/); }
});

test("齊閱：轉址到內網的不留，關掉就停，真人驗證時不讀", async (t) => {
  const { b, x, api, say, state, said, answers, room } = await start(t, ["agy"]);
  assert.match((await api({ do: "open", url: "file:///C:/x" })).error, /http/);
  await Promise.all([api({ do: "open", url: "https://a.example/" }), api({ do: "open", url: "https://a.example/#part" })]);
  assert.equal(b.opened, 1, "the same address twice is one page"); await until(() => state()?.pages[0].title === "頁1");

  b.sendsTo["https://a.example/2"] = "http://192.168.1.1/admin"; b.sendsTo["https://a.example/3"] = "http://127.0.0.1:8000/";
  await say(["agy"], [{ do: "collect", links: [1, 2, 9] }, { do: "open", link: 3 }, { do: "constructor" }]);
  assert.match(answers[0], /1\. x: \S+\.md\n2\. FAILED: .*內部網路.*\n9\. FAILED: .*\nDONE/); assert.deepEqual(b.asides, ["https://a.example/1"]);
  assert.match(answers[1], /^FAILED/); assert.equal(b.top.url, "https://a.example/", "back to where we were"); assert.match(answers[2], /^FAILED/);

  // only the newest are kept, texts and pictures counted apart
  for (let i = 0; i < 4; i++) { await say(["agy"]); await sleep(170); }
  const kept = readdirSync(join(x.dir, "ws", "pages", room)); assert.equal(kept.filter((f) => f.endsWith(".jpg")).length, 3); assert.equal(kept.filter((f) => /-page\d+\.md$/.test(f)).length, 3); assert.equal(kept.filter((f) => /-link\d+\.md$/.test(f)).length, 1, "what was collected does not push them out");

  b.top.title = "Just a moment..."; await until(() => state().pages[0].title.startsWith("Just")); b.reads = []; await sleep(170);
  assert.match((await say(["agy"]))[0], /真人/); assert.equal(b.reads.length, 0);
  // blocked is something else: nothing to click, and nobody goes on asking that web site
  b.top.title = "Attention Required! | Cloudflare"; await until(() => state().pages[0].title.startsWith("Attention")); await sleep(170);
  const shut = (await say(["agy"]))[0]; assert.match(shut, /直接封鎖/); assert.ok(!/完成驗證/.test(shut)); assert.equal(b.reads.length, 0); b.top.title = "魚塭"; await sleep(170);
  b.asides = []; b.sendsTo = {}; b.names = { "https://a.example/2": "Attention Required! | Cloudflare" };
  await say(["agy"], [{ do: "collect", links: [1, 2, 3] }]);
  assert.match(answers[0], /1\. x: \S+\.md\n2\. FAILED: .*blocked.*\n\(stopped: the web site blocks us/); assert.deepEqual(b.asides, ["https://a.example/1"]); b.names = null;

  b.asides = [];
  await say(["agy"], [{ ask: { do: "collect", links: [1, 2, 3] }, then: () => api({ do: "close" }) }]);
  assert.match(answers[0], /DONE/); assert.ok(b.asides.length <= 1, "it stops when the owner closes the page");
  await until(() => state() === null); assert.ok(!(await say(["agy"]))[0].includes("齊閱"));

  // a browser for tests never gets past that: say what to do about it
  b.test = true; const loaded = b.loaded; b.loaded = async (x) => Object.assign(b.of(x), { title: "Just a moment..." });
  await api({ do: "open", url: "https://a.example/" }); await until(() => said("換成正式版 Chrome")); await api({ do: "close" }); b.test = false; b.loaded = loaded;

  // closed by hand: the room hears of it once
  await api({ do: "open", url: "https://a.example/" }); b.tabs = [];
  await until(() => said("齊閱的視窗關掉了")); await sleep(200); assert.equal(said("齊閱的視窗關掉了"), 1);
});

test("齊閱：一個房間好幾頁，編號不變，可以移除，免費模型一樣看得到", async (t) => {
  const { b, p, room, api, say, state, answers } = await start(t, ["agy", "cline"]);
  const nos = (r) => state(r)?.pages.map((x) => x.no).join();
  await api({ do: "open", url: "https://a.example/" }); await api({ do: "open", url: "https://b.example/" }); await api({ do: "open", url: "https://c.example/" });
  await until(() => nos() === "1,2,3" && state().at === 3); assert.equal(b.windows, 1, "tabs of one window");
  assert.match((await api({ do: "open", url: "https://d.example/" })).error, /最多 3 頁/);
  await api({ do: "open", url: "https://b.example/" }); await until(() => state().at === 2); assert.equal(b.opened, 3, "it is there already: only to the front");

  // the one in front comes with the message, the others by number
  const [text] = await say(["agy"], [{ do: "look", page: 3 }, { do: "open", link: 1 }, { do: "look", page: 1 }, { do: "mark", text: "x", page: 9 }, { do: "open", link: 1, page: 3 }]);
  assert.match(text, /page number: 2\n/); assert.match(text, /<page-list>\n1\. 頁1 \| https:\/\/a\.example\/\n3\. 頁3 \| https:\/\/c\.example\/\n<\/page-list>/); assert.equal(text.match(/<\/page-list>/g).length, 1, "the page cannot end the list");
  assert.match(answers[0], /^ok\nnow: 頁3\n[\s\S]*page: 3\n[\s\S]*behind another one/); assert.match(answers[1], /^ok/); assert.equal(b.tabs.find((x) => x.target === "t3").url, "https://a.example/1", "the link goes to the page it was on");
  assert.match(answers[2], /page: 1\n/); assert.match(answers[3], /^FAILED: .*第 9 頁/); assert.match(answers[4], /^FAILED: .*look at page 3 first/);
  await until(() => state().pages.every((x) => x.given.agy)); assert.equal(b.top.target, "t2", "the owner stays where they were");

  // a free model gets the same as everybody (the owner's decision); a new address was not given to anybody yet
  await api({ do: "show", no: 1 }); await until(() => state().at === 1);
  const [same] = await say(["cline"], [{ do: "look", page: 2 }]);
  assert.match(same, /address: https:\/\/a\.example\//); assert.match(same, /2\. 頁2 \| https:\/\/b\.example\//); assert.match(answers[0], /^ok\nnow: 頁2/);
  b.of("t1").url = "https://mail.example/"; await until(() => state().pages[0].url.includes("mail")); assert.deepEqual(state().pages[0].given, {});

  // removing: the number is not used again; a tab the owner opens there joins the list
  await api({ do: "remove", no: 2 }); await until(() => nos() === "1,3"); assert.ok(!b.tabs.some((x) => x.target === "t2"));
  assert.match((await api({ do: "remove", no: 2 })).error, /第 2 頁/);
  b.tabs.push({ target: "own", url: "https://e.example/", title: "自己開的" }); await until(() => nos() === "1,3,4" && state().at === 4);

  // removed while the browser is still being asked: it does not come back
  b.slow = 80; await sleep(60); await api({ do: "remove", no: 4 }); await sleep(250); assert.equal(nos(), "1,3"); b.slow = 0;

  // ended while one more is being opened: nothing stays behind
  const more = api({ do: "open", url: "https://g.example/" }); await until(() => b.opening); await api({ do: "close" }); await more; assert.equal(b.tabs.length, 0);
  await api({ do: "open", url: "https://a.example/" }); await api({ do: "open", url: "https://c.example/" }); await until(() => nos() === "1,2");

  // another room has a window of its own and does not get these
  const { room: other } = await p.cmd({ do: "room.create", title: "別間", members: ["agy"] });
  await api({ do: "open", room: other, url: "https://f.example/" }); await until(() => nos(other) === "1"); await sleep(150);
  assert.equal(b.windows, 3); assert.equal(nos(), "1,2"); assert.equal(nos(other), "1");
  await api({ do: "remove", no: 1 }); await api({ do: "remove", no: 2 }); await until(() => state() === null); assert.equal(b.tabs.length, 1, "the last one ends it, the other room keeps its page");
  await api({ do: "close", room: other });
});

test("齊閱：背景讀的分頁，還在開的時候也不會被列進清單", async () => {
  const c = new Chrome({ port: 1, launch() {}, base: () => "http://chat/" }), tabs = [{ type: "page", targetId: "t1", url: "https://a.example/", title: "a" }];
  c.connect = async () => true;
  let created; // the browser lists a new tab before it answers that it made it
  c.call = async (m) => m === "Target.getTargets" ? { targetInfos: [...tabs] } : m === "Browser.getWindowForTarget" ? { windowId: 1 }
    : m === "Target.createTarget" ? (tabs.push({ type: "page", targetId: "bg", url: "https://b.example/", title: "b" }), new Promise((ok) => { created = () => ok({ targetId: "bg" }); })) : {};
  c.loaded = async () => { assert.deepEqual((await c.group(["t1"])).map((p) => p.target), ["t1"]); return {}; }; c.read = async () => "text";
  const reading = c.aside("https://b.example/", 100);
  assert.deepEqual((await c.group(["t1"])).map((p) => p.target), ["t1"]);
  created(); assert.equal(await reading, "text"); assert.equal(c.making, 0); assert.equal(c.behind.size, 0);
});

test("齊閱：翻頁只有左右鍵，有上限，兩位不會搶著翻，背後的頁不能翻", async (t) => {
  const { b, api, say, state, answers, said } = await start(t, ["agy", "opencode"], 150, { maxMoves: 2, moveMs: 3000 });
  await api({ do: "open", url: "https://a.example/" }); await api({ do: "open", url: "https://b.example/" }); await until(() => state()?.at === 2);
  const [text] = await say(["agy"], [{ do: "turn", to: "left" }, { do: "turn", to: "right" }, { do: "turn", to: "left" }]);
  assert.match(text, /"do":"turn"[\s\S]*as often as/); assert.doesNotMatch(text, /Quote short|Do not (copy|fetch)/); assert.match(answers[0], /^ok, pressed the left arrow key\nnow: 頁2/); assert.match(answers[1], /nothing changed/); assert.match(answers[2], /^FAILED: that was 2 times/);
  assert.deepEqual(b.turned, ["left", "right"]); assert.equal(said("在齊閱翻頁"), 1, "the room hears of it once");
  await say(["opencode"], [{ do: "turn", to: "left" }]); assert.match(answers[0], /^FAILED: agy is working/);
  await sleep(3000); await say(["opencode"], [{ do: "turn", to: "left" }, { do: "turn", to: "left", page: 1 }, { do: "turn", to: "Enter" }]);
  assert.match(answers[0], /^ok/); assert.match(answers[1], /^FAILED: page 1 is behind/); assert.match(answers[2], /^FAILED: turn needs/); assert.equal(b.turned.length, 3);
});

test("齊閱：代理能按按鈕，房間看得到；付款、登入、被蓋住的不按，跑到內網就退回來", async (t) => {
  const { b, api, say, state, answers, said } = await start(t, ["agy"], 150, { maxMoves: 6, afterMs: 10 });
  await api({ do: "open", url: "https://a.example/" }); await until(() => state()?.at === 1);
  b.buttons = { 目次: {}, 下一章: { href: "https://a.example/2" }, 確認付款: {}, "Sign out": {}, 會員: { login: true }, 蓋住: { covered: true }, 關著: { off: true }, 路由器: { href: "http://192.168.1.1/" }, 看: { many: 3 }, 另開: {}, 溜走: {}, 問: {} };
  const all = async (...texts) => { await say(["agy"], texts.map((x) => (typeof x === "string" ? { do: "click", text: x } : x))); return [...answers]; };
  const no = await all("確認付款", "Sign out", "會員", "蓋住", "關著", "路由器", "看", "沒有這個", { do: "click" }, { do: "click", text: "看", nth: 0 });
  for (const [i, why] of [/owner decides .*\(付款\)/, /owner decides .*\(sign out\)/, /owner decides .*\(log in\)/, /lies over it/, /switched off/, /內部網路/, /3 places/, /nothing that can be clicked/, /needs "text"/, /"nth" is/].entries()) assert.match(no[i], new RegExp(`^FAILED: .*${why.source}`));
  assert.equal(b.clicked.length, 0); assert.equal(said("在齊閱按了"), 0);
  b.onClick = (x) => { x.title = "目次開了"; }; const [ok] = await all("目次"); assert.match(ok, /^ok, clicked "目次"\S* ?.*\nnow: 目次開了/); assert.equal(said("agy 在齊閱按了「目次」"), 1);
  // it opens one more page: the answer is about that one
  b.onClick = () => { b.tabs.push({ target: "new", url: "https://b.example/", title: "新的" }); }; const [more] = await all("另開"); assert.match(more, /^ok, clicked "另開", it opened page 2\nnow: 新的/); await api({ do: "remove", no: 2 }); await until(() => state().at === 1);
  // somewhere it must not be: back again
  b.onClick = (x) => { x.url = "http://192.168.1.1/admin"; }; const [away] = await all("溜走"); assert.match(away, /^FAILED: .*內部網路/); assert.equal(b.top.url, "https://a.example/");
  b.onClick = null; b.clicked.length = 0;
  // what the owner's own message asks for is done; words that are not in it do not count
  const asks_ = (text, asked) => ({ do: "click", text, asked }), want = "@agy 幫我  按確認付款，再登入會員";
  await say(["agy"], [asks_("確認付款", "幫我 按確認付款"), asks_("會員", "登入會員"), asks_("Sign out", "請登出"), asks_("Sign out", "@agy"), asks_("Sign out", 1), { do: "click", text: "Sign out" }], want);
  assert.match(answers[0], /^ok, clicked "確認付款"/); assert.match(answers[1], /^ok, clicked "會員"/); for (const a of answers.slice(2, 5)) assert.match(a, /^FAILED: "asked" must be words/); assert.match(answers[5], /^FAILED: the owner decides/);
  assert.equal(b.clicked.length, 2); await say(["agy"], [asks_("確認付款", "按確認付款")]); assert.match(answers[0], /^FAILED: "asked"/, "an earlier message does not count for this one");
  b.dialog = true; const [asks] = await all("問"); assert.match(asks, /^ok, clicked "問", but the page does not answer.*dialog/); b.dialog = false;
});
