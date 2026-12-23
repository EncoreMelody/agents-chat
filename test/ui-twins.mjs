// Several sessions of one agent, on the built page, against fake agents. Uses no quota.
//   node test/ui-twins.mjs [folder for screenshots]
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openBrowser } from "./browser.mjs";
import { boot, sleep, until } from "./fake.mjs";

const shots = process.argv[2] ?? join(import.meta.dirname, "shots");
mkdirSync(shots, { recursive: true });
let slow = 6000;
const say = (words) => async ({ write }) => { await sleep(slow); write("", words); };
const x = await boot({ agy: say("一號做完了"), "agy-2": say("二號做完了"), "agy-3": say("三號"), claude: say("好"), hermes: say("好") }, { offline: ["agy-2", "agy-3"] });
const OLD = "11111111-2222-4333-8444-555555555555";
const talk = { id: OLD, title: "修船筆記", cwd: x.dir, tokens: 364000, dirs: ["D:/dock"], last: new Date().toISOString() };
x.config.CLIS.claude = { ...x.config.CLIS.claude };
x.config.CLIS.claude.outside = { isOpen: async () => talk.open !== false, list: async () => [talk], find: async (i) => (i === OLD ? talk : null) };
const browser = await openBrowser();
let failed = null;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text())); page.on("pageerror", (e) => errors.push(String(e)));
  const { room: id } = await x.app.commands["room.create"]({ title: "兩件事", members: ["agy"] });
  await page.goto(x.base);
  const room = page.getByRole("region", { name: "兩件事" }), box = room.locator("textarea"), side = page.locator(".side");
  const members = () => x.app.router.rooms[id].members;

  // busy: the page offers one more, and puts its name into the text
  await box.fill("@agy 做甲"); assert.equal(await room.locator(".spare").count(), 0); await box.press("Enter");
  await until(() => x.app.router.busy.agy);
  await box.fill("@agy 做乙");
  await room.getByText("agy 正在忙，這則會排隊").waitFor();
  await page.screenshot({ path: join(shots, "30-busy.png") });
  await room.getByRole("button", { name: "多開一位 agy 來做" }).click();
  await until(async () => (await box.inputValue()) === "@agy-2 做乙");
  assert.deepEqual(members(), ["agy", "agy-2"]);
  await box.press("Enter");
  await until(() => x.app.router.busy.agy && x.app.router.busy["agy-2"]); // both at once
  await room.locator(".typing", { hasText: "agy-2" }).waitFor();
  await page.screenshot({ path: join(shots, "31-both.png") });
  await room.getByText("一號做完了").waitFor(); await room.getByText("二號做完了").waitFor();
  assert.deepEqual((await side.locator(".crew b").allInnerTexts()).slice(0, 2), ["agy", "agy-2"]);

  // one is free: hand over to it instead of opening a third
  await until(() => !x.app.router.busy.agy && !x.app.router.busy["agy-2"]);
  await box.fill("@agy 做丙"); await box.press("Enter"); await until(() => x.app.router.busy.agy);
  await box.fill("@agy 做丁"); await room.getByRole("button", { name: "改給 agy-2（有空）" }).click();
  assert.equal(await box.inputValue(), "@agy-2 做丁");
  assert.equal(await room.locator(".spare").count(), 0);
  await room.locator(".pick", { hasText: "@agy-2" }).click(); // click = take the name out again
  assert.equal(await box.inputValue(), "做丁"); await box.fill("");

  // "+" above the agents: open one more, close it again
  assert.equal(await room.getByRole("button", { name: "叫代理起來或調整成員" }).count(), 0); // it moved to the left column
  const plus = side.getByRole("button", { name: "增加代理" });
  await plus.click(); await side.getByText("調整「兩件事」的成員").waitFor();
  const who = (t) => side.locator(".crew > li").filter({ has: page.getByText(t, { exact: true }) });
  assert.equal(await who("Hermes").getByRole("button", { name: "多開一位" }).count(), 0); // lives in a container
  await who("Claude").getByRole("button", { name: "加入" }).click(); await until(() => members().includes("claude"));
  await who("Claude").getByRole("button", { name: "移出" }).click(); await until(() => !members().includes("claude"));
  await who("agy").getByRole("button", { name: "多開一位" }).click();
  await who("agy-3").getByRole("button", { name: "收掉 agy-3" }).waitFor();
  await page.screenshot({ path: join(shots, "32-panel.png") });
  await who("agy-3").getByRole("button", { name: "收掉 agy-3" }).click();
  await who("agy-3").getByRole("button", { name: "確定收掉" }).click();
  await who("agy-3").waitFor({ state: "detached" });
  assert.deepEqual(members(), ["agy", "agy-2"]);
  await side.getByRole("button", { name: "完成" }).click(); assert.equal(await side.locator(".change").count(), 0);

  // the height of the agents: drag the line, the list scrolls, it is still so after a reload, two clicks undo it
  const crew = side.locator(".people"), grip = side.getByRole("separator", { name: "調整代理區高度" }), high = async () => Math.round((await crew.boundingBox()).height);
  const first = await high(), g = await grip.boundingBox(), drag = async (dy) => { const b = await grip.boundingBox(); await page.mouse.move(b.x + 60, b.y + 4); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + 4 + dy, { steps: 4 }); await page.mouse.up(); };
  await drag(first - 120);
  const low = await high(); assert.ok(low < first && Math.abs(low - 120) < 8, `${first} -> ${low}`);
  assert.ok(await side.locator(".crew").evaluate((e) => e.scrollHeight > e.clientHeight), "scrolls");
  await page.screenshot({ path: join(shots, "32b-low.png") });
  await drag(-2000); const top = await side.locator(".places").boundingBox(); assert.ok(top.height >= 100, `rooms keep ${top.height}`);
  assert.ok(await side.locator("footer").isVisible());
  const tall = await high(); await page.reload(); await room.waitFor(); assert.equal(await high(), tall);
  await grip.focus(); await page.keyboard.press("ArrowDown"); assert.ok(await high() < tall);
  await grip.dblclick(); assert.equal(await high(), first); assert.ok(g);

  // from the side column; what it said keeps its name and colour, also after a reload
  await side.getByRole("button", { name: "agy-2 換新對話或收掉" }).click();
  await page.screenshot({ path: join(shots, "33-side.png") });
  await side.getByRole("button", { name: "收掉 agy-2" }).click(); await side.getByRole("button", { name: "確定收掉" }).click();
  await side.locator(".crew b", { hasText: "agy-2" }).waitFor({ state: "detached" });
  await page.reload();
  const said = room.locator(".msg", { hasText: "二號做完了" });
  await said.waitFor();
  assert.equal(await said.locator("header b").innerText(), "agy-2");
  assert.equal(await said.evaluate((e) => e.style.getPropertyValue("--who")), x.config.MEMBERS.agy.color);
  await room.getByText("主人收掉了 agy-2").waitFor();
  await page.screenshot({ path: join(shots, "34-gone.png") });

  // one that never reports its state, with a message waiting: its panel offers both ways out
  assert.ok((await x.app.commands["member.add"]({ of: "agy", room: id })));
  await until(() => x.herdr.terminals["agy-2"] && !x.app.router.busy["agy-2"]);
  await side.locator(".crew b", { hasText: "agy-2" }).waitFor(); await sleep(400);
  Object.assign(x.herdr.terminals["agy-2"], { state: "unknown", created: 0 });
  await box.fill("@agy-2 還好嗎"); await box.press("Enter");
  const panel = page.locator(".ask", { hasText: "agy-2" });
  await panel.getByText("沒回報狀態").first().waitFor(); await until(() => x.app.router.queued("agy-2") === 1);
  await panel.getByRole("button", { name: "換新對話" }).waitFor();
  await page.screenshot({ path: join(shots, "35-silent.png") });
  await panel.getByRole("button", { name: "收掉 agy-2" }).click(); await panel.getByRole("button", { name: "確定收掉" }).click();
  await panel.waitFor({ state: "detached" });
  await room.getByText("1 則訊息一起取消").waitFor();

  // it was closed for good, and comes back with what it knew: from the list, into its room, even one that was swept away
  await x.app.commands["room.archive"]({ room: id, archived: true }); await room.waitFor({ state: "detached" });
  await side.getByRole("button", { name: "以前的對話" }).click();
  const past = page.getByRole("dialog", { name: "以前的對話" }), one = past.getByRole("listitem").filter({ has: page.getByText("agy-2", { exact: true }) });
  await one.getByText("二號做完了").waitFor(); await one.getByText("兩件事（已清掉）").waitFor();
  await page.screenshot({ path: join(shots, "36-past.png") });
  await past.getByRole("searchbox").fill("沒有這種東西"); await past.getByText("沒有符合").waitFor(); await past.getByRole("searchbox").fill("agy-2");
  assert.equal(await past.getByRole("button", { name: /^接回/ }).count(), 1);
  // another room, or a new one, instead of its own
  await one.getByRole("button", { name: /別的房間/ }).click();
  const where = one.getByRole("form"); await where.getByRole("button", { name: "接到這裡" }).waitFor();
  assert.ok(await where.getByRole("button", { name: "接到這裡" }).isDisabled(), "a new room needs a name");
  await where.getByRole("textbox", { name: "新房間的名稱" }).fill("延長賽");
  await page.screenshot({ path: join(shots, "36b-where.png") });
  await where.getByRole("button", { name: "接到這裡" }).click(); await past.waitFor({ state: "detached" });
  await page.getByRole("region", { name: "延長賽" }).getByText(/agy-2 接回了對話/).waitFor();
  await until(() => x.herdr.terminals["agy-2"]); await sleep(400);
  assert.ok(x.app.router.rooms[id].archived, "its old room stays as it was");
  await side.getByRole("button", { name: "以前的對話" }).click(); await one.getByText("現在就是這段").waitFor();
  await one.getByRole("button", { name: /別的房間/ }).click(); await one.getByRole("form").getByRole("combobox").selectOption({ label: "兩件事（已清掉，會開回來）" });
  await one.getByRole("checkbox", { name: "同時離開「延長賽」" }).waitFor(); assert.ok(await one.getByRole("checkbox", { name: "同時離開「延長賽」" }).isChecked());
  await one.getByRole("form").getByRole("button", { name: "搬過去" }).click(); await past.waitFor({ state: "detached" });
  await room.waitFor(); assert.ok(!x.app.router.rooms[id].archived);
  assert.deepEqual(Object.values(x.app.router.rooms).find((r) => r.title === "延長賽").members, [], "it moved: an empty room is fine");
  assert.ok((await x.app.commands["member.remove"]({ name: "agy-2" })) === undefined);
  await x.app.commands["room.archive"]({ room: id, archived: true });
  await side.getByRole("button", { name: "以前的對話" }).click(); await past.getByRole("searchbox").fill("agy-2");
  await one.getByRole("button", { name: /^接回/ }).click();
  await past.waitFor({ state: "detached" });
  await room.getByText(/agy-2 接回了對話/).waitFor();
  assert.ok(members().includes("agy-2"));
  await page.screenshot({ path: join(shots, "37-back.png") });
  await side.getByRole("button", { name: "以前的對話" }).click(); await one.getByText("現在就是這段").waitFor();
  await page.keyboard.press("Escape"); await past.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 390, height: 780 }); await page.waitForTimeout(300);
  await side.getByRole("button", { name: "以前的對話" }).click(); await past.waitFor();
  await page.screenshot({ path: join(shots, "38-past-phone.png") });
  await page.keyboard.press("Escape"); await past.waitFor({ state: "detached" }); await page.setViewportSize({ width: 1280, height: 800 });

  // from outside the chat: a copy into a new room
  await side.getByRole("button", { name: "以前的對話" }).click(); await past.getByRole("button", { name: "群聊以外的" }).click();
  const far = past.getByRole("listitem", { name: "修船筆記" }); await far.getByText("約 36 萬 token").waitFor(); await far.getByText("開在別的終端").waitFor(); await far.getByRole("button", { name: "繼續…" }).click(); await far.getByRole("button", { name: "接上終端" }).waitFor(); await far.getByRole("button", { name: "繼續…" }).click();
  await far.getByRole("button", { name: "接副本…" }).click(); await far.getByText("這段很長").waitFor();
  await far.getByRole("combobox").selectOption("+"); await far.getByRole("textbox", { name: "新房間的名稱" }).fill("船塢");
  await page.screenshot({ path: join(shots, "39-outside.png") });
  await far.getByRole("button", { name: "接副本進來" }).click(); await past.waitFor({ state: "detached" });
  await page.getByRole("region", { name: "船塢" }).getByText(/帶著「修船筆記」的記憶進來了/).waitFor();
  await page.screenshot({ path: join(shots, "40-copy.png") });
  talk.open = false; await x.app.commands["room.archive"]({ room: Object.values(x.app.router.rooms).find((r) => r.title === "船塢").id, archived: true });
  await side.getByRole("button", { name: "以前的對話" }).click(); await past.getByRole("button", { name: "群聊以外的" }).click();
  await far.getByRole("button", { name: "繼續…" }).click(); await far.getByText("會把原本這段搬進群聊").waitFor(); await far.getByRole("button", { name: "在這裡繼續" }).waitFor();
  await page.screenshot({ path: join(shots, "41-go-on.png") }); await page.keyboard.press("Escape");
  // The input box of a room that was hidden when the page opened is as high as any other.
  await page.reload(); const tabs = page.locator(".tabs > div button"); await tabs.first().waitFor(); assert.ok(await tabs.count() > 1);
  for (let i = 0; i < await tabs.count(); i++) { await tabs.nth(i).click(); await page.waitForTimeout(80); const h = await page.locator(".composer textarea:visible").evaluateAll((l) => l.map((e) => e.offsetHeight)); assert.ok(h.length && h.every((v) => v >= 34), `input box ${i}: ${h}`); }
  const last = page.locator(".composer textarea:visible").last(), rowHigh = (await last.boundingBox()).height; await last.fill("一\n二\n三"); assert.ok((await last.boundingBox()).height > rowHigh + 30); await last.fill(""); assert.equal((await last.boundingBox()).height, rowHigh);
  assert.deepEqual(errors, []);
  console.log("UI twins OK", shots);
} catch (e) { failed = e; for (const p of browser.contexts().flatMap((c) => c.pages())) await p.screenshot({ path: join(shots, "failed-twins.png") }).catch(() => {}); }
await browser.close();
if (failed) { console.error(failed); process.exit(1); }
process.exit(0);
