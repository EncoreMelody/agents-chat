// Drives the built page in a headless browser against fake agents. Uses no quota.
//   node test/ui.mjs [folder for screenshots]
import assert from "node:assert/strict";
import { copyFileSync, existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { boot, sleep, until } from "./fake.mjs";

const shots = process.argv[2] ?? join(import.meta.dirname, "shots");
mkdirSync(shots, { recursive: true });
const root = join(process.env.LOCALAPPDATA, "ms-playwright");
const shell = readdirSync(root).filter((d) => d.startsWith("chromium_headless_shell")).sort().at(-1);
const dir = join(root, shell);
const exe = readdirSync(dir, { recursive: true }).find((f) => /headless[-_]shell\.exe$/.test(f));

const CARD = `三種做法比較如下，我傾向**事件**。

\`\`\`openui
root = Stack([n, t, p, c, v])
n = Notice("good", "三種都做得到，差在維護成本")
t = CompareTable(["做法", "延遲", "缺點"], [["輪詢", "2 秒", "一直耗資源"], ["事件", "0.1 秒", "要處理斷線"], ["推播", "0.5 秒", "要多一個服務"]])
p = Progress("評估進度", 80, "剩下斷線測試")
c = Checklist("驗收", ["讀過規格", "量過延遲"], ["斷線測試"])
v = Vote("要採用哪一種？", ["輪詢", "事件"])
\`\`\``;
const EVIL = `<script>window.hacked=1</script><img src=x onerror="window.hacked=2"> ![圖](http://127.0.0.1:9/x.png) [點我](javascript:window.hacked=3) https://example.com/a

\`\`\`openui
root = Stack([n, m])
n = Notice("info", "<img src=x onerror=window.hacked=4>")
m = Mutation("delete_all", {})
\`\`\`
\`\`\`openui
root = Nope("壞掉的卡片"
\`\`\``;
const NOTE = `---
版本: 0.2.0
日期: 2026-12-22
---
# 咖啡機改版筆記

這次改三件事，==重點==是水量計算。詳細看 [[規格書]]。

> [!warning] 先關電源
> 清洗之前一定要先拔插頭。

## 目前數字

| 項目 | 舊 | 新 |
|---|---|---|
| 水量誤差 | 30 ml | 5 ml |
| 清洗時間 | 6 分鐘 | 4 分鐘 |

## 流程

\`\`\`mermaid
flowchart LR
  A[磨豆] --> B[沖煮] --> C[出杯]
\`\`\`

## 待辦

- [x] 量過舊機
- [ ] 裝水量計

## 程式

\`\`\`js
const 米 = 脈波 / 每米脈波; // 換算
\`\`\`

<img src=x onerror="window.hacked=9"><script>window.hacked=8</script>
`;
const slow = (ms, fn) => async (a) => { await sleep(ms); fn(a); };
let round = 0;
const x = await boot({
  agy: async (a) => { if (/安全/.test(a.text)) { a.write("", EVIL); return; } if (/我選/.test(a.text)) { a.write("", "好，就用事件。"); return; } await sleep(400); a.write("", CARD); },
  claude: slow(1500, (a) => a.write("codex", `第 ${++round} 棒，@codex 幫我看斷線的情況`)),
  codex: slow(1500, (a) => a.write("claude", "斷線後 2 秒重連，歷史會補齊。@claude 你再確認")),
  opencode: async () => {}, cline: slow(6000, (a) => a.write("", "收到，我來整理")),
}, { offline: ["opencode"], limits: { maxHandoffs: 2 } });
const browser = await chromium.launch({ executablePath: join(dir, exe) });
let failed = null;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  page.setDefaultTimeout(12000);
  const errors = [];
  const outside = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => { if (!r.url().startsWith(x.base) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
  await page.goto(x.base);
  const make = async (title, members) => {
    await page.getByRole("button", { name: "開房間", exact: true }).first().click();
    await page.getByPlaceholder("房間名稱").fill(title);
    for (const b of await page.locator(".newroom fieldset input").all()) await b.uncheck();
    for (const m of members) await page.locator(".newroom fieldset label", { hasText: m }).locator("input").check();
    await page.locator(".newroom button", { hasText: "開房間" }).click();
    await page.getByRole("heading", { name: title }).waitFor();
  };
  await make("通訊方式", ["agy"]); await make("斷線處理", ["Claude", "Codex"]); await make("手冊整理", ["cline"]);
  const room = (t) => page.getByRole("region", { name: t });
  const box = (t) => room(t).getByRole("textbox");

  // one room at a time, chosen with a tab or in the column on the left; a half-typed message stays
  const tab = (t) => page.locator(".tabs button", { hasText: t }), side = page.getByRole("complementary", { name: "房間和代理" });
  const place = (t) => side.locator(".places .row", { hasText: t });
  assert.equal(await page.locator(".room:visible").count(), 1);
  assert.equal(await tab("手冊整理").getAttribute("aria-pressed"), "true", "a new room opens at once");
  await tab("斷線處理").click(); await box("斷線處理").fill("打到一半");
  await place("通訊方式").click();
  assert.equal(await room("斷線處理").isVisible(), false); assert.equal(await tab("通訊方式").getAttribute("aria-pressed"), "true");
  const wideRoom = await room("通訊方式").boundingBox(); assert.ok(wideRoom.width > 1100, `the room has the whole width: ${wideRoom.width}`);
  assert.ok((await page.locator(".tabs").boundingBox()).height < 45);
  // somebody speaks in a room that is not on the screen: a dot, gone after a look
  await tab("斷線處理").click(); assert.equal(await box("斷線處理").inputValue(), "打到一半"); await box("斷線處理").fill("");
  await box("斷線處理").fill("@claude 開始前先報到"); await box("斷線處理").press("Enter"); await tab("手冊整理").click();
  await place("斷線處理").locator(".new").waitFor(); await tab("斷線處理").locator(".new").waitFor();
  assert.ok(await page.locator(".tabs span").evaluateAll((l) => l.every((e) => e.scrollWidth <= e.clientWidth)), "tab titles are not cut while there is space");
  await page.screenshot({ path: join(shots, "20-tabs.png") });
  await tab("斷線處理").click(); await until(async () => (await page.locator(".new").count()) === 0);
  await room("斷線處理").locator(".banner.stop").waitFor({ timeout: 20000 });
  // a new name: in the tab, or two clicks in the column; Esc keeps the old one, Enter while choosing characters does not end it
  await room("斷線處理").getByRole("button", { name: "改名" }).click();
  const naming = page.getByRole("textbox", { name: "房間的新名稱" });
  await naming.fill("斷線對策"); await naming.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })));
  assert.equal(await naming.count(), 1); await page.screenshot({ path: join(shots, "24-rename.png") });
  await naming.press("Enter"); await tab("斷線對策").waitFor(); await place("斷線對策").waitFor();
  await place("斷線對策").dblclick(); await naming.fill("不要這個"); await naming.press("Escape"); await tab("斷線對策").waitFor();
  await tab("斷線對策").dblclick(); await naming.fill("斷線處理"); await room("斷線對策").locator(".log").click(); await tab("斷線處理").waitFor();
  // out of the room with one click, back in by naming it
  await until(async () => room("斷線處理").getByRole("button", { name: "把 Codex 移出房間" }).isEnabled());
  await room("斷線處理").getByRole("button", { name: "把 Codex 移出房間" }).click();
  await room("斷線處理").getByText("Codex 離開房間").waitFor(); assert.equal(await room("斷線處理").locator(".member").count(), 1);
  assert.equal(await room("斷線處理").getByRole("button", { name: /移出房間/ }).count(), 0, "the last one stays");
  await page.evaluate(() => 0); await box("斷線處理").fill("@codex 回來"); await room("斷線處理").locator(".foot").getByText("會叫醒").waitFor(); await box("斷線處理").fill("");
  await room("斷線處理").getByRole("button", { name: "叫代理起來或調整成員" }).click(); await room("斷線處理").locator(".who", { hasText: "Codex" }).getByRole("button", { name: "加入" }).click();
  await room("斷線處理").getByRole("button", { name: "把 Codex 移出房間" }).waitFor(); await room("斷線處理").getByRole("button", { name: "叫代理起來或調整成員" }).click();
  // the edge of the column: drag, limits, keys, and it is remembered
  const edge = page.getByRole("separator", { name: "調整側欄寬度" }), wide = async () => Math.round((await side.boundingBox()).width);
  const drag = async (to) => { const b = await edge.boundingBox(); await page.mouse.move(b.x + 4, 400); await page.mouse.down(); await page.mouse.move(to, 400, { steps: 5 }); await page.mouse.up(); };
  await drag(360); assert.equal(await wide(), 360); await page.screenshot({ path: join(shots, "25-wide-side.png") });
  await page.reload(); await edge.waitFor(); assert.equal(await wide(), 360);
  await drag(20); assert.equal(await wide(), 190); await drag(1300); assert.equal(await wide(), 520);
  await edge.press("ArrowLeft"); assert.equal(await wide(), 500); await edge.dblclick(); assert.equal(await wide(), 244);
  // the column folds, the icons stay, and it is remembered
  await side.getByRole("button", { name: "收起側欄" }).click();
  assert.ok((await side.boundingBox()).width <= 52); assert.equal(await side.locator(".crew .face:visible").count(), 7);
  await page.screenshot({ path: join(shots, "21-rail.png") });
  await page.reload(); await room("斷線處理").waitFor(); assert.ok((await side.boundingBox()).width <= 52);
  await side.getByRole("button", { name: "打開側欄" }).click();
  // a new conversation: asks first, then the terminal is replaced
  await side.getByRole("button", { name: "agy 換新對話" }).click(); await side.getByRole("button", { name: "取消" }).click();
  assert.equal(x.herdr.closed, undefined);
  await side.getByRole("button", { name: "Claude 換新對話" }).click();
  await page.screenshot({ path: join(shots, "22-renew.png") });
  await side.getByRole("button", { name: "換新對話", exact: true }).click();
  await room("斷線處理").getByText("Claude 換了新對話").waitFor();
  assert.deepEqual(x.herdr.closed, ["claude"]);
  await until(() => x.herdr.terminals.claude); await until(async () => /有空/.test(await side.locator(".crew li", { hasText: "Claude" }).innerText()));
  x.herdr.sent.length = 0;
  // from here on: all rooms side by side
  await page.getByRole("button", { name: "並排全部房間" }).click();
  assert.equal(await page.locator(".room:visible").count(), 3);

  // no "@": a note, nobody is woken
  await box("手冊整理").fill("cline 這句沒有 @，不該叫醒誰");
  assert.match(await room("手冊整理").locator(".foot").innerText(), /只留言/);
  await box("手冊整理").press("Enter");
  await room("手冊整理").getByText("這句沒有 @").waitFor();
  await sleep(500);
  assert.equal(x.herdr.sent.length, 0);

  // "@" opens the picker, those present come first
  await box("通訊方式").pressSequentially("請比較三種通訊方式 @");
  const options = await room("通訊方式").getByRole("option").allInnerTexts();
  assert.match(options[0], /agy/); assert.match(options.at(-1), /all/);
  assert.deepEqual(options.slice(-4, -1).map((o) => o.split("\n")[0]), ["@opencode", "@hermes", "@openclaw"]); // not present: last
  // found by its first letters, picked with Enter, and the page says who will be woken
  await box("通訊方式").pressSequentially("her");
  await box("通訊方式").press("Enter");
  assert.equal(await box("通訊方式").inputValue(), "請比較三種通訊方式 @hermes ");
  await room("通訊方式").getByText("會叫醒 Hermes").waitFor();
  await box("通訊方式").fill("");
  await box("通訊方式").pressSequentially("請比較三種通訊方式 @");
  await page.screenshot({ path: join(shots, "1-picker.png") });
  await box("通訊方式").press("Enter");
  assert.equal(await box("通訊方式").inputValue(), "請比較三種通訊方式 @agy ");
  await box("通訊方式").press("Enter");
  // click a present agent instead of typing
  await box("斷線處理").fill("斷線時怎麼辦？");
  await room("斷線處理").locator(".pick", { hasText: "@claude" }).click();
  assert.match(await box("斷線處理").inputValue(), /@claude/);
  await box("斷線處理").press("Enter");
  await box("手冊整理").fill("@cline 把手冊目錄列出來"); await box("手冊整理").press("Enter");

  // three conversations move at the same time
  await until(async () => (await page.locator(".typing").count()) >= 2);
  await room("通訊方式").getByText("評估進度").waitFor();
  // the icon is the state light: a busy one blinks, one that is not here is grey, and every one stays inside its box
  const look = await page.locator(".crew .face").evaluateAll((l) => l.map((e) => { const b = e.getBoundingClientRect(), i = e.firstChild.getBoundingClientRect(), c = getComputedStyle(e.firstChild);
    return { tone: e.className, moves: c.animationName, faded: c.opacity, inside: i.left >= b.left && i.right <= b.right && i.top >= b.top && i.bottom <= b.bottom && i.width > 10 }; }));
  assert.equal(look.length, 7); assert.ok(look.every((x) => x.inside), JSON.stringify(look));
  assert.ok(look.some((x) => /busy/.test(x.tone)) && look.filter((x) => /busy/.test(x.tone)).every((x) => x.moves === "blink"));
  assert.ok(look.filter((x) => /off/.test(x.tone)).every((x) => x.moves === "none" && Number(x.faded) < 0.5));
  await page.screenshot({ path: join(shots, "2-wall.png") });

  // card button -> shows the sentence -> sends as the owner
  await room("通訊方式").getByRole("button", { name: "事件", exact: true }).click();
  assert.match(await room("通訊方式").locator(".confirm").innerText(), /我選：事件/);
  const before = x.herdr.sent.length;
  await room("通訊方式").locator(".confirm button", { hasText: "送出" }).click();
  await until(() => x.herdr.sent.length > before);
  await room("通訊方式").getByText("好，就用事件").waitFor();

  // "+" wakes a sleeping agent up and puts it in the room
  await room("通訊方式").getByRole("button", { name: "叫代理起來或調整成員" }).click();
  await page.screenshot({ path: join(shots, "3-plus.png") });
  await room("通訊方式").locator(".who", { hasText: "opencode" }).getByRole("button", { name: "叫起來" }).click();
  await room("通訊方式").locator(".pick", { hasText: "@opencode" }).waitFor();
  assert.ok(Object.values(x.app.router.rooms).find((r) => r.title === "通訊方式").members.includes("opencode"));

  // handoff limit
  await room("斷線處理").locator(".banner.stop").waitFor({ timeout: 20000 });
  await page.screenshot({ path: join(shots, "4-limit.png") });

  // hostile message
  await box("通訊方式").fill("@agy 安全測試"); await box("通訊方式").press("Enter");
  await room("通訊方式").getByText("圖片沒有載入").waitFor();
  await until(async () => (await room("通訊方式").locator(".broken:visible").count()) >= 1);
  await sleep(300);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal(await page.locator(".log script, .log img").count(), 0);
  assert.equal(await page.locator('.log a[href^="javascript"]').count(), 0);
  assert.deepEqual(outside.filter((u) => !u.startsWith(x.base.replace("http", "ws"))), []);
  await page.screenshot({ path: join(shots, "5-hostile.png") });

  // Chinese input: Enter while choosing characters must not send
  await box("手冊整理").fill("ㄋㄧ");
  await box("手冊整理").evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })));
  assert.equal(await box("手冊整理").inputValue(), "ㄋㄧ");

  // ---- attachments and preview ----
  const r1 = room("通訊方式");
  const panel = page.getByRole("complementary", { name: "預覽" });
  await box("通訊方式").fill("");
  await r1.locator("input[type=file]").setInputFiles([{ name: "筆記.md", mimeType: "text/markdown", buffer: Buffer.from(NOTE) }]);
  await r1.locator(".att", { hasText: "筆記.md" }).locator("small", { hasText: / B| KB/ }).waitFor();
  // paste a screenshot, then a long text
  await box("通訊方式").evaluate(async (el) => {
    const c = Object.assign(document.createElement("canvas"), { width: 300, height: 160 }); const g = c.getContext("2d"); g.fillStyle = "#1d6b57"; g.fillRect(0, 0, 300, 160);
    const blob = await new Promise((ok) => c.toBlob(ok));
    const paste = (fill) => { const d = new DataTransfer(); fill(d); el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); };
    paste((d) => d.items.add(new File([blob], "image.png", { type: "image/png" })));
    paste((d) => d.setData("text/plain", "長".repeat(5000)));
  });
  await r1.locator(".att", { hasText: /貼圖-.*png/ }).waitFor(); await r1.locator(".att", { hasText: /貼上的文字-.*txt/ }).waitFor();
  assert.equal(await box("通訊方式").inputValue(), "");
  await r1.locator(".att", { hasText: "貼上的文字" }).getByRole("button", { name: /拿掉/ }).click();
  // drop on the room
  await r1.evaluate((el) => { const d = new DataTransfer(); d.items.add(new File(["<h1 id=t>x</h1><script>try{parent.document.title='hacked'}catch{t.textContent='沙盒正常'}</script>"], "頁面.html", { type: "text/html" })); for (const k of ["dragover", "drop"]) el.dispatchEvent(new DragEvent(k, { dataTransfer: d, bubbles: true, cancelable: true })); });
  await r1.locator(".att", { hasText: "頁面.html" }).waitFor();
  await until(async () => (await r1.locator(".att", { hasText: "上傳中" }).count()) === 0);
  await r1.locator(".pick", { hasText: "@opencode" }).click();
  assert.match(await r1.locator(".outside").innerText(), /外部/); // a free model is warned about
  await r1.locator(".pick", { hasText: "@opencode" }).click();
  await page.screenshot({ path: join(shots, "7-attach.png") });
  await r1.locator(".send").click(); // files alone are enough
  await r1.locator(".file", { hasText: "筆記.md" }).waitFor();
  assert.equal(await r1.locator(".att").count(), 0);
  await until(async () => r1.locator(".file.pictured img").evaluate((i) => i.naturalWidth === 300).catch(() => false));

  // Markdown laid out for people
  await r1.locator(".file", { hasText: "筆記.md" }).click();
  await panel.getByRole("heading", { name: "咖啡機改版筆記" }).waitFor();
  await panel.locator(".callout.warn", { hasText: "先關電源" }).waitFor();
  await panel.locator("img.diagram").waitFor({ timeout: 15000 });
  assert.equal(await panel.locator(".doc table tbody tr").count(), 2);
  assert.equal(await panel.locator(".doc mark").innerText(), "重點");
  assert.equal(await panel.locator(".doc input[type=checkbox]").count(), 2);
  assert.equal(await panel.locator(".doc script, .doc [onerror]").count(), 0);
  assert.equal(await panel.locator(".props").innerText().then((s) => /版本/.test(s)), true);
  await page.screenshot({ path: join(shots, "8-doc.png") });
  // it follows the file
  const notePath = Object.values(x.app.router.rooms).map((q) => x.app.store.messages(q.id)).flat().flatMap((m) => m.files ?? []).find((f) => f.name === "筆記.md").path;
  writeFileSync(notePath, "# 改好了\n\n新的內容");
  await panel.getByRole("heading", { name: "改好了" }).waitFor({ timeout: 6000 });
  // a page runs, but cannot touch the chat
  await r1.locator(".file", { hasText: "頁面.html" }).click();
  await page.frameLocator(".preview iframe").getByText("沙盒正常").waitFor();
  assert.notEqual(await page.title(), "hacked");
  await panel.getByRole("button", { name: "放大" }).click();
  assert.equal(await r1.isVisible(), false);
  await panel.getByRole("button", { name: "縮小" }).click();
  await panel.getByRole("button", { name: "上一個檔案" }).click();
  await panel.getByRole("heading", { name: "改好了" }).waitFor();

  // every other kind, with real files when they are there (test/samples.py makes them)
  const samples = process.env.SAMPLES;
  if (samples && existsSync(samples)) {
    const into = join(x.config.WORKSPACE, "files", "樣本"); mkdirSync(into, { recursive: true });
    for (const f of readdirSync(samples)) copyFileSync(join(samples, f), join(into, f));
    const look = async (names, check) => { for (const n of names) {
      await box("通訊方式").fill(join(into, n)); await box("通訊方式").press("Enter");
      await r1.locator(".file", { hasText: n }).last().click();
      await panel.getByRole("heading", { name: n, exact: true, level: 2 }).waitFor();
      await check(n);
    } };
    const pic = async (n) => { try { await until(() => panel.locator(".pic img").evaluate((i) => i.complete && i.naturalWidth > 0).catch(() => false), 9000); } catch { throw new Error(`no picture: ${n}`); } };
    await look(["圖片.bmp", "圖片.gif", "圖片.webp", "圖片.ico", "向量.svg", "圖片.tiff", "設計.psd", "grid.heic", "圖示.icns"], pic);
    await page.screenshot({ path: join(shots, "9-picture.png") });
    await look(["影片.mp4", "舊影片.avi"], async (n) => { try { await until(() => panel.locator("video").evaluate((v) => v.videoWidth > 0 && v.duration > 2).catch(() => false), 12000); } catch { throw new Error(`no video: ${n}`); } });
    await look(["紀錄.xlsx"], async () => { await panel.getByRole("cell", { name: "218.5" }).waitFor({ timeout: 15000 }); await panel.getByRole("button", { name: "水壓 紀錄" }).click(); await panel.getByRole("cell", { name: "牛頓" }).waitFor(); });
    await page.screenshot({ path: join(shots, "10-sheet.png") });
    await look(["舊表.csv"], async () => panel.getByRole("cell", { name: "墊片,大" }).waitFor());
    await look(["snappy.parquet"], async () => panel.getByRole("cell", { name: "bool_col", exact: true }).waitFor());
    await look(["書.epub"], async () => { const f = page.frameLocator(".book iframe"); await f.getByText("第一章 開始").waitFor(); assert.equal(await f.locator("h1").evaluate((h) => getComputedStyle(h).color), "rgb(1, 2, 3)"); assert.equal(await f.locator("img").evaluate((i) => i.naturalWidth), 640); await panel.getByRole("button", { name: "下一章" }).click(); await f.getByText("第二章 結束").waitFor(); });
    await look(["心智圖.xmind"], async () => panel.locator(".doc li", { hasText: "影片" }).last().waitFor());
    await look(["壓縮.zip", "a.7z", "a.rar", "a.tar.gz"], async () => panel.getByText(/解開後/).waitFor());
    await look(["程式.py"], async () => panel.locator(".hljs-comment").waitFor());
    await look(["字型.ttf"], async () => until(() => page.evaluate(() => [...document.fonts].some((f) => f.family.includes("preview-font") && f.status === "loaded"))));
    await look(["說明.docx", "圖面.pdf"], async () => panel.locator('iframe[src*="/view/"]').waitFor({ timeout: 20000 }));
    await look(["Hello.class"], async () => panel.getByText("沒辦法預覽").waitFor());
    console.log("samples OK");
  }
  await r1.getByRole("button", { name: /^檔案 \d/ }).click();
  await r1.locator(".shelf .file").first().waitFor();
  await panel.getByRole("button", { name: "關閉" }).click();
  assert.equal(await panel.count(), 0);
  await r1.getByRole("button", { name: /^檔案 \d/ }).click();

  // ---- answer a terminal's question here ----
  const manual = Object.values(x.app.router.rooms).find((r) => r.title === "手冊整理").id;
  const atWork = () => { x.app.router.busy.cline = { room: manual, thread: "t", at: Date.now(), posted: true, msgIds: [] }; }; // so the answer is written into that room
  atWork();
  x.herdr.ask("cline", [" Bash command", " <img src=x onerror=window.hacked=7>", " Do you want to proceed?"], ["Yes", "Yes, and don't ask again for `ls`", "No, and tell cline what to do"], () => { x.herdr.terminals.cline.state = "done"; });
  const asked = page.getByRole("region", { name: "cline 在問你" });
  await asked.getByRole("button", { name: /可以，以後同類的不再問/ }).waitFor();
  assert.match(await page.title(), /等你回答/);
  const [qb, rb] = [await asked.boundingBox(), await room("手冊整理").boundingBox()];
  assert.ok(Math.abs(qb.y - rb.y) < 4 && qb.x < rb.x, "beside the rooms, not above them");
  await page.screenshot({ path: join(shots, "12-ask.png") });
  // a narrow window still puts them left and right
  const full = page.viewportSize();
  await page.setViewportSize({ width: 640, height: 700 });
  await until(async () => (await page.locator(".room:visible").count()) === 1);
  const [qn, rn] = [await asked.boundingBox(), await page.locator(".room:visible").first().boundingBox()];
  assert.ok(Math.abs(qn.y - rn.y) < 14 && qn.x + qn.width <= rn.x && rn.x + rn.width <= 640, `side by side at 640: ${JSON.stringify([qn, rn])}`);
  await page.screenshot({ path: join(shots, "13-ask-narrow.png") });
  await page.setViewportSize(full);
  await asked.getByRole("button", { name: /^不可以/ }).click();
  await asked.waitFor({ state: "detached" });
  assert.deepEqual(x.herdr.pressed, ["cline:down", "cline:down", "cline:enter"]);
  assert.equal(await page.title(), "agents-chat");
  atWork();
  x.herdr.ask("cline", [" Bash command", " │ node -v", " Do you want to proceed?"], ["Yes", "No"], () => { x.herdr.terminals.cline.state = "done"; });
  await asked.getByRole("button", { name: /^可以/ }).first().click();
  await asked.waitFor({ state: "detached" });
  // both answers are one closed line; a click shows the commands
  const kept = room("手冊整理").locator(".log details");
  await kept.getByText(/問了 2 次，你選了 .*No.* 1 次、Yes 1 次/).waitFor();
  assert.equal(await kept.getByText("node -v").isVisible(), false);
  await page.screenshot({ path: join(shots, "24-answers.png") });
  await kept.locator("summary").click();
  await kept.getByText("node -v").waitFor();
  await page.screenshot({ path: join(shots, "25-answers-open.png") });
  x.app.router.release("cline");
  // no numbered list: the whole screen and a few keys
  x.herdr.ask("cline", ["Trust this folder?   [Allow]  Reject"], [], () => { x.herdr.terminals.cline.state = "done"; });
  await asked.getByText("Trust this folder?").waitFor();
  await asked.getByRole("button", { name: "Enter", exact: true }).click();
  await asked.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.hacked), undefined);

  // ---- backstage ----
  await page.getByRole("button", { name: "後台", exact: true }).click();
  const back = page.getByRole("dialog", { name: "群聊後台" });
  await back.locator(".cast button", { hasText: "Claude" }).click();
  await back.getByRole("button", { name: "詳細", exact: true }).click();
  await back.getByRole("button", { name: "耐心老師" }).click();
  await back.getByRole("button", { name: "關閉" }).click();
  await back.getByText("還有沒存的修改").waitFor();
  await back.getByRole("button", { name: "儲存" }).click();
  await back.getByText("已儲存").waitFor();
  await back.getByText("看代理實際收到的內容").click();
  assert.match(await back.locator("pre").innerText(), /Length: 詳細[\s\S]*耐心的老師/);
  await back.locator(".sheet").evaluate((e) => { e.scrollTop = 0; });
  await page.screenshot({ path: join(shots, "14-backstage.png") });
  // the model: what it runs on, a menu asked from its own program, and the switch
  const mod = back.getByRole("group", { name: "模型" });
  await mod.getByText("sonnet", { exact: true }).waitFor();
  await mod.getByRole("button", { name: "換模型" }).click();
  await mod.getByRole("button", { name: /Big 2/ }).waitFor();
  await mod.getByRole("textbox", { name: "找模型" }).fill("tiny");
  assert.equal(await mod.getByRole("button", { name: /Big 2/ }).count(), 0);
  await mod.getByRole("textbox", { name: "找模型" }).fill("");
  await mod.getByRole("button", { name: /Big 2/ }).click();
  await page.screenshot({ path: join(shots, "16-model.png") });
  await mod.getByRole("button", { name: "換成 lab/big-2" }).click();
  await mod.locator("strong", { hasText: "lab/big-2" }).waitFor({ timeout: 15000 });
  assert.ok(x.herdr.argvs.some((v) => v[0] === "claude" && v.includes("lab/big-2") && v.includes("s-claude")));
  // the fixed texts: change one, a broken one is refused, back to the original
  await back.locator(".cast button", { hasText: "底層提示詞" }).click();
  await back.getByRole("textbox", { name: "群聊規則" }).waitFor();
  await page.screenshot({ path: join(shots, "17-prompts.png") });
  await back.getByRole("button", { name: "每次叫醒的說明" }).click();
  const box_ = back.getByRole("textbox", { name: "每次叫醒的說明" });
  const first = await box_.inputValue();
  await box_.fill(first.replace("{messages}", ""));
  await back.getByRole("button", { name: "關閉" }).click();
  await back.getByText("還有沒存的修改").waitFor();
  await back.getByRole("button", { name: "儲存" }).click();
  await back.getByText("沒有存：少了 {messages}").waitFor();
  await box_.press("Control+End");
  await back.getByRole("button", { name: "{messages}", exact: true }).click();
  assert.match(await box_.inputValue(), /\{messages\}$/);
  assert.equal(await back.getByRole("button", { name: "儲存" }).isDisabled(), true, "the same as before: nothing to save");
  await box_.fill(`${first}\n叫我老闆`);
  await back.getByRole("button", { name: "儲存" }).click();
  await back.getByRole("button", { name: "每次叫醒的說明（改過）" }).waitFor();
  await back.getByText("看代理實際收到的內容").click();
  assert.match(await back.locator("details[open] pre").innerText(), /room: lobby[\s\S]*叫我老闆/);
  await page.screenshot({ path: join(shots, "18-prompts-wake.png") });
  await back.getByRole("button", { name: "換回原版" }).click();
  await back.getByRole("button", { name: "儲存" }).click();
  await back.getByRole("button", { name: "每次叫醒的說明", exact: true }).waitFor();
  assert.equal(await box_.inputValue(), first);
  await back.getByRole("button", { name: "關閉" }).click();
  await back.waitFor({ state: "detached" });
  await room("斷線處理").locator(".msg .role", { hasText: "老師" }).first().waitFor();

  // a page from an older version replaces itself, but not while something is half typed
  const older = await browser.newPage();
  let loads = 0;
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  await older.route("**/assets/index-*.js", async (r) => { const res = await r.fetch(); const js = await res.text(); loads++; await r.fulfill({ response: res, body: loads === 1 ? js.replaceAll(version, "0.0.1") : js }); });
  await older.goto(x.base);
  await older.locator(".room:visible textarea").first().fill("打到一半");
  await older.getByText("群聊已更新成").waitFor();
  await sleep(1500);
  assert.equal(loads, 1);
  await older.locator(".room:visible textarea").first().fill("");
  await until(() => loads === 2);
  await older.locator(".room:visible").first().waitFor();
  assert.equal(await older.getByText("群聊已更新成").count(), 0);
  await older.close();

  // put a room away and bring it back
  await box("手冊整理").fill("");
  await room("手冊整理").getByRole("button", { name: "清掉這個房間" }).click();
  await room("手冊整理").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "清掉的房間 1" }).click();
  await page.screenshot({ path: join(shots, "19-swept.png") });
  await page.locator(".swept .row", { hasText: "手冊整理" }).click();
  await room("手冊整理").waitFor();
  assert.equal(await page.getByText("清掉的房間").count(), 0); // nothing left to bring back

  // reload keeps the history; phone width shows one room at a time
  await page.reload();
  await room("通訊方式").getByText("好，就用事件").waitFor();
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, colorScheme: "dark" });
  await phone.goto(x.base);
  await phone.locator(".tabs button", { hasText: "通訊方式" }).click();
  await phone.waitForTimeout(500);
  assert.equal(await phone.locator(".room:visible").count(), 1);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.screenshot({ path: join(shots, "6-phone-dark.png") });
  await phone.getByRole("button", { name: "打開側欄" }).click(); await phone.screenshot({ path: join(shots, "23-phone-side.png") });
  await phone.locator(".places .row", { hasText: "通訊方式" }).click(); assert.ok((await phone.locator(".side").boundingBox()).width < 60, "folds after a choice");
  await phone.locator(".room:visible .file", { hasText: "筆記.md" }).first().click();
  await phone.locator(".preview .doc h1").waitFor();
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.screenshot({ path: join(shots, "11-phone-doc.png") });
  await phone.locator(".preview").getByRole("button", { name: "關閉" }).click();
  await phone.getByRole("button", { name: "後台", exact: true }).click();
  await phone.locator(".backstage textarea").first().waitFor();
  assert.equal(await phone.evaluate(() => { const d = document.querySelector(".sheet"); return d.scrollWidth <= d.clientWidth; }), true);
  await phone.screenshot({ path: join(shots, "15-phone-backstage.png") });

  // the bridge dies: the page says so
  await x.app.close();
  await page.getByText("和橋接器斷線").waitFor();
  assert.deepEqual(errors.filter((e) => !/WebSocket|Failed to (load|fetch)|ERR_CONNECTION/.test(e)), []);
  console.log("UI OK", shots);
} catch (e) { failed = e; for (const p of browser.contexts().flatMap((c) => c.pages())) await p.screenshot({ path: join(shots, "failed.png") }).catch(() => {}); }
await browser.close();
if (failed) { console.error(failed); process.exit(1); }
process.exit(0);
