// The browser window beside the chat, driven over its local debugging port (Chrome DevTools Protocol).
// It is a normal Chrome or Edge with a profile of its own, see browser.ps1. An agent may press an arrow key or click one named button there, see Pages.act. Nothing here types.
// The owner browses there as anywhere else: which tab is open is asked from the browser, not from the page. We enter a
// page only for the moment when somebody asks for something, and leave it again. Where a web site wants to see a human,
// that is the owner: we wait or say so, and do not try to get past it.
import { WebSocket } from "ws";
import { findButton, findText, inField, readPage, scrollPage } from "./inpage.mjs";

const ARROWS = { left: ["ArrowLeft", 37], up: ["ArrowUp", 38], right: ["ArrowRight", 39], down: ["ArrowDown", 40] };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const GONE = /No target with given id|No session with given id|Target closed|target closed|Browser window not found|No web contents/i;

export class Chrome {
  /** launch(): starts the browser when it is not running.  base(): the address of the chat page.  share: how much of the screen the chat keeps. */
  constructor({ port, launch, base, share = 0.42, timeoutMs = 12000 }) {
    Object.assign(this, { port, launch, base, share, timeoutMs, ws: null, n: 0, waits: new Map(), windows: new Map(), opener: new Map(), behind: new Set(), making: 0 });
  }

  // ---- the connection ----
  async find() {
    try { return (await (await fetch(`http://127.0.0.1:${this.port}/json/version`, { signal: AbortSignal.timeout(2000) })).json()).webSocketDebuggerUrl ?? null; } catch { return null; }
  }
  async connect(start = false) {
    if (this.ws?.readyState === WebSocket.OPEN) return true;
    return this.coming ??= this.reach(start).finally(() => { this.coming = null; });
  }
  async reach(start) {
    let url = await this.find();
    if (!url && start) {
      await this.launch();
      for (const end = Date.now() + 15000; !url && Date.now() < end;) { await pause(300); url = await this.find(); }
    }
    if (!url) { if (start) throw new Error("瀏覽器沒有打開。請用桌面的「啟動群聊」開一次群聊再試"); return false; }
    const ws = new WebSocket(url, { maxPayload: 64 << 20, handshakeTimeout: 4000 });
    await new Promise((ok, bad) => { ws.once("open", ok); ws.once("error", bad); });
    ws.on("error", () => {});
    ws.on("message", (d) => {
      const m = JSON.parse(d);
      const w = this.waits.get(m.id);
      if (!w) return;
      this.waits.delete(m.id);
      if (m.error) w.bad(new Error(m.error.message)); else w.ok(m.result);
    });
    ws.on("close", () => { if (this.ws === ws) this.ws = null; for (const w of this.waits.values()) w.bad(new Error("Target closed")); this.waits.clear(); });
    this.ws = ws;
    return true;
  }
  call(method, params = {}, sessionId = undefined, timeoutMs = this.timeoutMs) {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Target closed"));
    const id = ++this.n;
    return new Promise((ok, bad) => {
      const t = setTimeout(() => { this.waits.delete(id); bad(new Error("這一頁沒有反應，可能正跳出對話框，或還在載入")); }, timeoutMs);
      this.waits.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, bad: (e) => { clearTimeout(t); bad(e); } });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  // Into the page, do it, and out again.
  async inside(target, fn) {
    const { sessionId } = await this.call("Target.attachToTarget", { targetId: target, flatten: true });
    try { return await fn(sessionId); } finally { await this.call("Target.detachFromTarget", { sessionId }).catch(() => {}); }
  }
  // In a world of our own: the scripts of the page cannot see or change what we do.
  async run(target, fn, ...args) {
    return this.inside(target, async (s) => {
      const { frameTree } = await this.call("Page.getFrameTree", {}, s, 6000);
      const { executionContextId: contextId } = await this.call("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "agents-chat" }, s, 6000);
      const r = await this.call("Runtime.evaluate", { contextId, returnByValue: true, awaitPromise: true, expression: `(${fn})(...${JSON.stringify(args)})` }, s);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text);
      return r.result.value;
    });
  }

  // ---- windows ----
  async tabs() { return (await this.call("Target.getTargets")).targetInfos.filter((t) => t.type === "page"); }
  async windowOf(target) { return this.call("Browser.getWindowForTarget", { targetId: target }); }
  async place(windowId, bounds) {
    await this.call("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await this.call("Browser.setWindowBounds", { windowId, bounds });
  }
  /** The chat to the left, the page to the right of it. Gives the old place of the chat, to put it back later. */
  async dock(target) {
    const chat = (await this.tabs()).find((t) => t.url.startsWith(this.base()));
    if (!chat) return null; // the chat is open in another browser
    const [w, p] = [await this.windowOf(chat.targetId), await this.windowOf(target)];
    if (w.windowId === p.windowId) return null;
    const at = await this.run(chat.targetId, () => ({ left: screen.availLeft, top: screen.availTop, width: screen.availWidth, height: screen.availHeight }));
    const width = Math.max(420, Math.round(at.width * this.share));
    const ours = { left: at.left, top: at.top, width, height: at.height };
    await this.place(w.windowId, ours);
    await this.place(p.windowId, { left: at.left + width, top: at.top, width: at.width - width, height: at.height });
    return { was: w.bounds, ours: (await this.windowOf(chat.targetId)).bounds };
  }
  /** Back to where the chat was, unless the owner moved it in the meantime. */
  async undock({ was, ours }) {
    const chat = (await this.tabs()).find((t) => t.url.startsWith(this.base()));
    if (!chat) return;
    const { windowId, bounds } = await this.windowOf(chat.targetId);
    if (["left", "top", "width", "height"].some((k) => Math.abs((bounds[k] ?? 0) - ours[k]) > 2)) return;
    const { windowState = "normal", ...place } = was;
    if (windowState === "normal") await this.place(windowId, place); else await this.call("Browser.setWindowBounds", { windowId, bounds: { windowState } });
  }

  // ---- the page ----
  /** beside: a page whose window gets one more tab. Otherwise a new window. */
  async open(url, beside = null) {
    await this.connect(true);
    if (beside) await this.show(beside);
    return (await this.call("Target.createTarget", { url, newWindow: !beside })).targetId;
  }
  async go(target, url) { const r = await this.inside(target, (s) => this.call("Page.navigate", { url }, s, 20000)); if (r.errorText) throw new Error(`打不開（${r.errorText}）`); }
  async show(target) { await this.call("Target.activateTarget", { targetId: target }); }
  async close(target) { await this.call("Target.closeTarget", { targetId: target }); }
  /** Until its name stops changing. A web site that checks for a human first gets the time it needs. */
  async loaded(target, ms = 25000) {
    let last = "", since = Date.now();
    for (const end = Date.now() + ms; Date.now() < end; await pause(300)) {
      const t = (await this.tabs()).find((x) => x.targetId === target);
      if (!t) return null;
      const name = `${t.url} ${t.title}`;
      if (name !== last) { last = name; since = Date.now(); }
      if (Date.now() - since > 1500 && t.title && t.url !== "about:blank" && !isCheck(t.title)) return t;
      if (isCheck(t.title) && Date.now() - since > 3000 && await this.isTest()) return t; // it will not get any further
    }
    return (await this.tabs()).find((x) => x.targetId === target) ?? null;
  }
  /** The pages that belong together: these, what they opened (a reader, a login), and what else the owner has in the
   *  same window. not: pages of other rooms. The one the owner used last has front: true. */
  async group(targets, not = new Set()) {
    if (!await this.connect()) return [];
    const tabs = (await this.tabs()).filter((t) => !t.url.startsWith(this.base()) && !not.has(t.targetId) && !this.behind.has(t.targetId) && (targets.includes(t.targetId) || (!this.making && /^https?:/.test(t.url)))); // making: a new one may be ours, look again next time
    if (!tabs.length) return [];
    await Promise.all(tabs.map(async (t) => {
      if (t.openerId) this.opener.set(t.targetId, t.openerId);
      const w = await this.windowOf(t.targetId).catch(() => null);
      if (w) this.windows.set(t.targetId, w.windowId);
    }));
    const ids = new Set(targets), homes = new Set(targets.map((t) => this.windows.get(t)).filter(Boolean));
    for (let n = -1; n !== ids.size;) { // what a page opened may have opened something itself
      n = ids.size;
      for (const t of tabs) if (homes.has(this.windows.get(t.targetId)) || ids.has(this.opener.get(t.targetId))) { ids.add(t.targetId); homes.add(this.windows.get(t.targetId)); }
    }
    const mine = tabs.filter((t) => ids.has(t.targetId));
    // the browser lists its pages with the one used last on top
    const order = mine.length < 2 ? mine.map((t) => t.targetId) : (await (await fetch(`http://127.0.0.1:${this.port}/json/list`, { signal: AbortSignal.timeout(3000) })).json()).map((t) => t.id);
    const front = order.find((id) => mine.some((t) => t.targetId === id));
    return mine.map((t) => ({ target: t.targetId, url: t.url, title: t.title, front: t.targetId === front }));
  }
  async read(target, max) { return this.run(target, readPage, max); }
  async shot(target) { return this.inside(target, async (s) => Buffer.from((await this.call("Page.captureScreenshot", { format: "jpeg", quality: 70 }, s, 8000)).data, "base64")); }
  async scroll(target, to) { return this.run(target, scrollPage, to); }
  /** One press of an arrow key, for readers that turn pages with it. True when something changed on the screen. */
  async turn(target, to) {
    if (await this.run(target, inField)) throw new Error("the owner is typing or choosing something on the page, an arrow key would change it there. Ask them to click on the book once");
    const before = await this.shot(target), [key, code] = ARROWS[to];
    await this.inside(target, async (s) => {
      for (const type of ["rawKeyDown", "keyUp"]) await this.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code }, s, 6000);
    });
    for (let i = 0; i < 8; i++) {
      await pause(300);
      if (!before.equals(await this.shot(target))) { await pause(700); return true; } // the page may still be sliding in
    }
    return false;
  }
  async button(target, text, nth) { return this.run(target, findButton, text, nth); }
  /** One click there. False when the page does not answer afterwards: usually it shows a dialog and waits for the owner. */
  async click(target, x, y) {
    return this.inside(target, async (s) => {
      const mouse = (type, more = {}) => this.call("Input.dispatchMouseEvent", { type, x, y, ...more }, s, 5000);
      await mouse("mouseMoved");
      await mouse("mousePressed", { button: "left", clickCount: 1 });
      return mouse("mouseReleased", { button: "left", clickCount: 1 }).then(() => true, (e) => { if (isGone(e)) return true; return false; });
    });
  }
  async mark(target, text, color, name) { return this.run(target, findText, text, color, name); }
  /** Reads another page without taking the owner away from this one. */
  async aside(url, max, check = () => {}) {
    let targetId;
    this.making++;
    try { ({ targetId } = await this.call("Target.createTarget", { url, background: true })); this.behind.add(targetId); } finally { this.making--; }
    try { const t = await this.loaded(targetId, 15000); if (!t) throw new Error("Target closed"); check(t); return await this.read(targetId, max); } finally { await this.close(targetId).catch(() => {}); this.behind.delete(targetId); }
  }
  /** A browser for tests says so to every web site, and gets no further where they want to see a human. */
  async isTest() { try { return (await this.call("Browser.getBrowserCommandLine")).arguments.includes("--enable-automation"); } catch { return false; } } // others do not answer this
  stop() { this.ws?.close(); }
}
/** The page in between, where a web site finds out whether a human is there. */
export const isCheck = (title) => /^(請稍候|请稍候|Just a moment|Verifying you are human|Checking your browser)/i.test(title);
/** The page of a firewall that says no. Nothing to click there, and asking again makes it worse. */
export const isBlocked = (title) => /^(Attention Required! \| Cloudflare|Access denied \|)/i.test(title);
export const isGone = (e) => GONE.test(e.message);
