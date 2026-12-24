// The browser window beside the chat, driven over its local debugging port (Chrome DevTools Protocol).
// It is a normal Chrome or Edge with a profile of its own, see browser.ps1. Nothing here types, clicks or sends forms.
import { WebSocket } from "ws";
import { findText, readPage, scrollPage } from "./inpage.mjs";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const GONE = /No target with given id|No session with given id|Target closed|target closed|Browser window not found|No web contents/i;

export class Chrome {
  /** launch(): starts the browser when it is not running.  base(): the address of the chat page.  share: how much of the screen the chat keeps. */
  constructor({ port, launch, base, share = 0.42, timeoutMs = 12000 }) {
    Object.assign(this, { port, launch, base, share, timeoutMs, ws: null, n: 0, waits: new Map(), sessions: new Map(), windows: new Map(), opener: new Map(), known: new Set() });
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
      if (m.method === "Target.detachedFromTarget") for (const [t, s] of this.sessions) if (s === m.params.sessionId) this.sessions.delete(t);
      const w = this.waits.get(m.id);
      if (!w) return;
      this.waits.delete(m.id);
      if (m.error) w.bad(new Error(m.error.message)); else w.ok(m.result);
    });
    ws.on("close", () => { if (this.ws === ws) this.ws = null; this.sessions.clear(); for (const w of this.waits.values()) w.bad(new Error("Target closed")); this.waits.clear(); });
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
  async session(target) {
    if (!this.sessions.has(target)) this.sessions.set(target, (await this.call("Target.attachToTarget", { targetId: target, flatten: true })).sessionId);
    return this.sessions.get(target);
  }
  // In a world of our own: the scripts of the page cannot see or change what we do.
  async run(target, fn, ...args) {
    const s = await this.session(target);
    const { frameTree } = await this.call("Page.getFrameTree", {}, s, 6000);
    const { executionContextId: contextId } = await this.call("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "agents-chat" }, s, 6000);
    const r = await this.call("Runtime.evaluate", { contextId, returnByValue: true, awaitPromise: true, expression: `(${fn})(...${JSON.stringify(args)})` }, s);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text);
    return r.result.value;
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
  async open(url) { await this.connect(true); return (await this.call("Target.createTarget", { url, newWindow: true })).targetId; }
  async go(target, url) { const r = await this.call("Page.navigate", { url }, await this.session(target), 20000); if (r.errorText) throw new Error(`打不開（${r.errorText}）`); }
  async show(target) { await this.call("Target.activateTarget", { targetId: target }); await this.call("Page.bringToFront", {}, await this.session(target)); }
  async close(target) { await this.call("Target.closeTarget", { targetId: target }); }
  async loaded(target, ms = 12000) {
    for (const end = Date.now() + ms; Date.now() < end; await pause(250)) if (await this.run(target, () => document.readyState === "complete" && location.href !== "about:blank").catch(() => false)) break;
    await pause(700); // many pages write their text only now
  }
  /** What the owner looks at now: they may have changed the tab, or the page opened a window (a reader, a login).
   *  Gives null when the window is closed. */
  async now(target) {
    if (!await this.connect()) return null;
    const tabs = (await this.tabs()).filter((t) => !t.url.startsWith(this.base()));
    for (const t of tabs) if (t.openerId) this.opener.set(t.targetId, t.openerId);
    const windowOf = async (t) => { const { windowId } = await this.windowOf(t.targetId).catch(() => ({})); if (windowId) this.windows.set(t.targetId, windowId); return windowId; };
    const mine = tabs.find((t) => t.targetId === target);
    const windowId = mine ? await windowOf(mine) : this.windows.get(target), parent = this.opener.get(target);
    const near = [];
    for (const t of tabs) {
      if (t === mine) continue;
      const kin = t.targetId === parent || this.opener.get(t.targetId) === target || (parent && this.opener.get(t.targetId) === parent);
      if (await windowOf(t) === windowId || kin) near.push({ t, born: this.opener.get(t.targetId) === target && !this.known.has(t.targetId) });
    }
    const look = async (t) => { try { return await this.run(t.targetId, () => ({ focus: document.hasFocus(), visible: document.visibilityState === "visible" })); } catch { return { focus: false, visible: false }; } };
    const me = mine ? await look(mine) : null;
    let at = mine;
    const born = near.find((n) => n.born); // just opened by this page: the owner has it in front
    if (born) at = born.t;
    else if (!me?.focus && near.length) {
      for (const n of near) Object.assign(n, await look(n.t));
      at = (near.find((n) => n.focus) ?? (me?.visible ? null : near.find((n) => n.visible)))?.t ?? mine ?? near.find((n) => n.t.targetId === parent)?.t ?? near[0].t;
    }
    for (const t of tabs) this.known.add(t.targetId);
    return at ? { target: at.targetId, url: at.url, title: at.title } : null;
  }
  async read(target, max) { return this.run(target, readPage, max); }
  async shot(target) { return Buffer.from((await this.call("Page.captureScreenshot", { format: "jpeg", quality: 70 }, await this.session(target), 8000)).data, "base64"); }
  async scroll(target, to) { return this.run(target, scrollPage, to); }
  async mark(target, text, color, name) { return this.run(target, findText, text, color, name); }
  /** Reads another page without taking the owner away from this one. */
  async aside(url, max) {
    const { targetId } = await this.call("Target.createTarget", { url, background: true });
    try { await this.loaded(targetId); return await this.read(targetId, max); } finally { await this.close(targetId).catch(() => {}); }
  }
  stop() { this.ws?.close(); }
}
export const isGone = (e) => GONE.test(e.message);
