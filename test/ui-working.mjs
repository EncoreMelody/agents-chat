// The small scene beside an agent that works, step by step, in a headless browser. Uses no quota.
//   node test/ui-working.mjs [folder for screenshots]
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBrowser } from "./browser.mjs";
import { boot, page as owner, until } from "./fake.mjs";

const shots = process.argv[2] ?? join(import.meta.dirname, "shots");
mkdirSync(shots, { recursive: true });
const gate = () => { let open; const wait = new Promise((ok) => { open = ok; }); return { open, wait }; };
const read = gate(), work = gate(), end = gate();
const agy = async ({ text, write }) => {
  await read.wait; writeFileSync(/run anything else: (\S+)/.exec(text)[1], "收到。我要做兩件事：\n- 先查三個地方\n- 再寫成一份比較");
  await work.wait; write("", "查好了，三個地方都有貨。"); await end.wait;
};
const x = await boot({ agy, claude: async () => {} }), browser = await openBrowser(), errors = [];
const p = await owner(x.base);
try {
  const { room } = await p.cmd({ do: "room.create", title: "查庫存", members: ["agy"] }), { room: other } = await p.cmd({ do: "room.create", title: "別的事", members: ["agy"] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 640 }, locale: "zh-TW" });
  page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(x.base); await page.locator(".tabs button", { hasText: "查庫存" }).click();
  const here = page.getByRole("region", { name: "查庫存" }), line = here.locator(".typing"), scene = line.locator(".scene");
  const moves = (part) => scene.evaluate((e, q) => (q === "::after" ? getComputedStyle(e, q) : getComputedStyle(e.querySelector(".face"))).animationName, part);
  const step = async (name, words, shot) => { await here.locator(`.scene.s-${name}`).waitFor(); assert.match(await line.innerText(), words); await page.waitForTimeout(700); await page.screenshot({ path: join(shots, shot) }); };

  await p.cmd({ do: "say", room, to: ["agy"], text: "三個地方有沒有貨？" });
  await step("read", /agy 正在讀你的訊息\s*\d+ 秒/, "30-read.png"); assert.equal(await moves(".face"), "nod");
  read.open(); await step("work", /agy 動工中/, "31-work.png"); assert.deepEqual([await moves(".face"), await moves("::after")], ["jump", "come"]);
  const ack = here.locator(".msg.ack"); assert.match(await ack.innerText(), /收到[\s\S]*先查三個地方/); assert.equal(await ack.locator(".tag").innerText(), "收到");
  // the icon is in the air while the block is under it, and on the ground when it is not
  const at = (ms) => scene.evaluate((e, t) => { for (const a of e.getAnimations({ subtree: true })) { a.pause(); a.currentTime = t; } const f = e.querySelector(".face").getBoundingClientRect(), b = e.getBoundingClientRect(), m = new DOMMatrix(getComputedStyle(e, "::after").transform).m41; return { up: b.bottom - 2 - f.bottom, left: f.left - b.left, right: f.right - b.left, block: m }; }, ms);
  for (let t = 0; t < 1500; t += 25) { const s = await at(t); if (s.block + 5 > s.left + 2 && s.block < s.right - 2) assert.ok(s.up > 7, `it lands on the block at ${t} ms: ${JSON.stringify(s)}`); }
  await scene.evaluate((e) => { for (const a of e.getAnimations({ subtree: true })) a.play(); });
  // few pictures per second: the browser itself draws nothing in between, and it does go on
  const seen = await page.evaluate(async () => { const all = () => document.getAnimations().filter((a) => a.effect.getTiming().iterations === Infinity), times = new Set(); let running = 0; await new Promise((ok) => setTimeout(ok, 400));
    for (let i = 0; i < 50; i++) { await new Promise((ok) => setTimeout(ok, 20)); times.add(all()[0].currentTime); running += all().filter((a) => a.playState === "running").length; } return { times: times.size, running, moving: all().length }; });
  assert.ok(seen.moving >= 3 && seen.running === 0 && seen.times >= 5 && seen.times <= 14, JSON.stringify(seen));
  // a question for it in another room: it waits there, and the page says why
  await p.cmd({ do: "say", room: other, to: ["agy"], text: "@agy 順便" }); await page.locator(".tabs button", { hasText: "別的事" }).click();
  const there = page.getByRole("region", { name: "別的事" }); await there.locator(".scene.s-busy").waitFor(); assert.match(await there.locator(".typing").innerText(), /正在忙別的/); await page.screenshot({ path: join(shots, "32-queue.png") });
  await page.locator(".tabs button", { hasText: "查庫存" }).click();
  x.herdr.terminals.agy.state = "blocked"; x.herdr.onChange(); await step("ask", /停著等你回答/, "33-ask.png"); x.herdr.terminals.agy.state = "working"; x.herdr.onChange();
  // no movement for those who asked their computer for none
  await page.emulateMedia({ reducedMotion: "reduce" }); await here.locator(".scene.s-work").waitFor(); assert.deepEqual([await moves(".face"), await moves("::after")], ["none", "none"]); await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.emulateMedia({ colorScheme: "dark" }); await step("work", /動工中/, "34-dark.png"); await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 420, height: 640 }); await page.screenshot({ path: join(shots, "35-narrow.png") }); await page.setViewportSize({ width: 1100, height: 640 });
  work.open(); await here.getByText("三個地方都有貨").waitFor(); await step("end", /正在收尾/, "36-end.png");
  end.open(); await until(async () => (await line.count()) === 0);
  assert.deepEqual(errors, []); console.log("ok: read, work, waiting, question, end, no motion");
} finally { read.open(); work.open(); end.open(); p.c.end(true); await browser.close(); await x.app.close(); }
process.exit();
