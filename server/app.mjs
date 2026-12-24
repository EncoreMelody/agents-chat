// The bridge: MQTT broker + web page + rules, wired to Herdr on one side and the dashboard on the other.
import http from "node:http";
import net from "node:net";
import { randomBytes, randomUUID } from "node:crypto";
import { openSync, readSync, closeSync, mkdirSync, writeFileSync, existsSync, readFileSync, statSync, readdirSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { Aedes } from "aedes";
import { WebSocketServer, createWebSocketStream } from "ws";
import { Router, OWNER } from "./router.mjs";
import pkg from "../package.json" with { type: "json" };
import { Outbox } from "./outbox.mjs";
import { swap } from "./swap.mjs";
import { SESSION } from "./relay.mjs";
import { Sessions, described, firstWords } from "./sessions.mjs";
import { Store } from "./store.mjs";
import { LIMIT, Personas } from "./persona.mjs";
import { Prompts } from "./prompts.mjs";
import { Models, NO_MENU } from "./models.mjs";
import { KEYS, choose, readDialog, screenMark } from "./dialog.mjs";
import { Files } from "./files.mjs";
import { addTwin, family, nextName, savedTwins } from "./twins.mjs";
import { Converter, decode } from "./convert.mjs";
import { Chrome } from "./chrome.mjs";
import { Pages, readRequest } from "./pages.mjs";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const DIST = resolve(process.env.AGENTS_CHAT_DIST ?? join(ROOT, "web", "dist")); // tests may serve a build that is not live yet
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json" };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; font-src 'self' data:; connect-src 'self'; frame-src 'self' http://127.0.0.1:* http://localhost:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const HISTORY = 200; // messages per room sent to a page when it opens
const MAX_TEXT = 20000;
const MAX_ACK = 600; // "got it": longer than that is an answer

// aedes calls read() once per "readable" event and expects everything that is buffered. On this Node a
// read() returns a single chunk, so an MQTT packet split over several WebSocket frames never completed.
function readAll(stream) {
  const read = stream.read.bind(stream);
  stream.read = (n) => {
    if (n != null) return read(n);
    const parts = [];
    for (let b = read(); b !== null; b = read()) parts.push(b);
    return parts.length > 1 ? Buffer.concat(parts) : parts[0] ?? null;
  };
  return stream;
}

const id = (p) => `${p}-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
const iso = (t) => new Date(t).toISOString();
const slash = (p) => p.replaceAll("\\", "/");

export async function createApp({ config, herdr, log = () => {}, tickMs = 500 }) {
  const { LIMITS, LAUNCH, CONTEXT, HOST, HTTP_PORT, MQTT_PORT, DATA_DIR, WORKSPACE, MAX_SAME, FILES, PREVIEW_ROOTS, TOOLS, LENGTHS, START_LENGTH, CARD_TEMPLATES, PAGE } = config;
  const MEMBERS = { ...config.MEMBERS }; // grows and shrinks: see "member.add"
  const names = Object.keys(MEMBERS);
  for (const n of names) {
    if (!/^[a-z][a-z0-9-]{0,24}$/.test(n) || ["owner", "system", "all", "none", "null"].includes(n)) throw new Error(`config.mjs 的成員代號「${n}」不能用：要小寫英文開頭，只用英文、數字、減號`);
    if (!Array.isArray(MEMBERS[n].run) || !MEMBERS[n].run.length) throw new Error(`config.mjs 的成員「${n}」沒有寫 run（啟動指令）`);
    MEMBERS[n].label ??= n;
  }
  let closed = false;
  const store = new Store(DATA_DIR);
  const saved = store.loadState();
  // Before the router: it drops everybody it does not know from the rooms.
  for (const [n, of] of Object.entries(saved.twins ?? {})) if (Object.hasOwn(MEMBERS, of) && !Object.hasOwn(MEMBERS, n)) addTwin(MEMBERS, names, of, n);
  const forks = saved.forks ?? {}; // agent -> { from, id, cwd, title, told }: it is in a copy of a conversation from outside the chat
  const links = saved.links ?? {}; // agent -> { address, pid, created, id, title, at, state, told }: it is a terminal of the owner, open since before
  for (const [n, l] of Object.entries(links)) if (Object.hasOwn(MEMBERS, n)) herdr.link(n, l); else delete links[n];
  const mixed = saved.mixed ?? {}; // agent -> true: a second session of it was opened once, see Models.session
  const prompts = new Prompts({ path: join(DATA_DIR, "prompts.json"), root: ROOT, lengths: LENGTHS });
  const personas = new Personas({ path: join(DATA_DIR, "personas.json"), names, lengths: Object.keys(LENGTHS), start: START_LENGTH, say: (l) => prompts.text(`length-${l}`), parent: (n) => MEMBERS[n]?.of });
  const rulesSeen = saved.rulesSeen ?? {}; // agent -> which edition of the rules it was last told to read
  const models = new Models({ members: MEMBERS, ...(config.CLIS && { clis: config.CLIS }) });
  const modelOf = (n) => personas.get(n).model || MEMBERS[n].model || "";
  const switching = new Set(); // its terminal is being replaced
  const resume = saved.resume ?? {}; // agent -> conversation to go on with at the next start
  const fresh = saved.fresh ?? {}; // agent -> when it started without any memory of the rooms: it gets the latest messages again
  const blank = saved.blank ?? {}; // agent -> when the owner gave it a new conversation: it gets nothing older than this
  const unused = saved.unused ?? {}; // agent -> true: nothing was said yet in its new conversation, so there is nothing to go on with
  const talks = saved.talks ?? {}; // agent -> name of its conversation, for programs where we choose the name
  const on = saved.on ?? {}; // agent -> the conversation it is in, as far as we know: some programs tell it only after an answer
  const lost = saved.lost ?? {}; // agent -> { from, to }: it is back in an older conversation and was in another one in between
  const back = {}; // agent -> the entry of sessions.jsonl the owner asked for, until its terminal is open
  const sessions = new Sessions(join(DATA_DIR, "sessions.jsonl"));
  const router = new Router({ limits: LIMITS, members: MEMBERS, state: saved.router });
  const tasks = saved.tasks ?? {};
  const outbox = new Outbox(join(WORKSPACE, "outbox"), names, { settleMs: LIMITS.settleMs });
  for (const n of names) mkdirSync(join(WORKSPACE, "inbox", n), { recursive: true });
  const files = new Files({ dir: join(WORKSPACE, "files"), roots: [WORKSPACE, ...PREVIEW_ROOTS], limits: FILES, ...(config.SHELL && { shell: config.SHELL }) });
  const converter = new Converter({ cache: join(DATA_DIR, "preview-cache"), tools: TOOLS, limits: FILES });
  mkdirSync(join(WORKSPACE, "tasks"), { recursive: true });
  writeFileSync(join(WORKSPACE, "empty-mcp.json"), '{"mcpServers":{}}\n');
  const RULES = slash(join(WORKSPACE, "AGENT_RULES.md"));
  const writeRules = () => writeFileSync(join(WORKSPACE, "AGENT_RULES.md"), `\uFEFF${prompts.rules()}\n`);
  writeRules();

  // ---- MQTT broker ----
  const token = randomBytes(24).toString("base64url");
  const broker = await Aedes.createBroker({
    maximumPacketSize: 256 * 1024,
    // A last-will message would be a way to publish: nobody needs one here.
    preConnect: (client, packet, done) => done(packet.will ? new Error("no will") : null, !packet.will),
    authenticate: (client, user, pass, done) => {
      client.isOwner = client.conn.viaWeb === true && user === OWNER && String(pass ?? "") === token;
      if (client.conn.viaWeb && !client.isOwner) return done(Object.assign(new Error("auth"), { returnCode: 4 }), false);
      done(null, true);
    },
    authorizePublish: (client, packet, done) => {
      if (!client) return done(null);
      if (client.isOwner && packet.topic === "chat/cmd" && !packet.retain) return done(null);
      done(new Error("read only"));
    },
  });
  broker.on("clientError", () => {});
  broker.on("connectionError", () => {});
  // One at a time. aedes numbers a packet first and stores a retained one before sending it, so a later
  // plain packet could overtake it; the older number then looked like a duplicate and was dropped.
  let line = Promise.resolve();
  const publish = (topic, value, retain = false) => {
    const payload = value === undefined ? "" : JSON.stringify(value); // nothing + retain = the topic is gone
    line = line.then(() => new Promise((ok) => broker.publish({ cmd: "publish", topic, payload, qos: 0, retain, dup: false }, () => ok())));
  };

  // ---- state to the dashboard ----
  let dirty = true;
  const last = new Map();
  const publishState = (topic, value) => {
    const s = JSON.stringify(value);
    if (last.get(topic) === s) return;
    last.set(topic, s);
    publish(topic, value, true);
  };
  // Open for a while and never said how it is. Its screen may show a menu, or its start went wrong.
  const silent = (n) => { const t = herdr.terminals[n]; return t?.state === "unknown" && !launching.has(n) && Date.now() - t.created > LIMITS.silentMs; };
  const agentState = (n) => {
    const t = herdr.terminals[n];
    const b = router.busy[n];
    const now = Date.now();
    return {
      name: n, of: MEMBERS[n].of ?? null, more: canAdd(n), title: personas.get(n).title, label: MEMBERS[n].label, color: MEMBERS[n].color, icon: MEMBERS[n].icon ?? "agent", free: MEMBERS[n].free,
      online: Boolean(t), terminal: t ? `${t.name}（${t.address}）` : null, state: t?.state ?? "offline", kind: t?.kind ?? null,
      room: b?.room ?? null, stuck: Boolean(b && t && now - b.at > LIMITS.noStartMs && t.state !== "working"), queued: router.queued(n), launching: launching.get(n) ?? (switching.has(n) ? "starting" : null), launchError: launchError[n] ?? null, copy: forks[n]?.title ?? null, linked: links[n]?.title ?? null, attention: Boolean(attention[n]) || silent(n), silent: silent(n) && !attention[n],
      wakesLastHour: (wakeLog[n] ?? []).filter((x) => now - x < 3600_000).length,
    };
  };
  const canAdd = (n) => !models.cli(n)?.named && family(MEMBERS, n).length < MAX_SAME;
  const bridgeState = () => ({
    order: [...names],
    version: pkg.version, online: true, pausedAll: router.pausedAll, herdr: herdr.reachable, tagged, limits: LIMITS, files: FILES, workspace: WORKSPACE,
  });
  const launching = new Map(); // agent -> "queued" | "starting"; one at a time, see startNext()
  const launchError = {};
  const attention = {}; // agent -> { until } : its terminal shows a dialog only the owner may answer
  const hold = {}; // agent -> time: do not try before that
  const wakeLog = {};
  const tagged = Boolean(process.env.HC_TERMINAL_ID); // without it our text looks like the owner typed it
  // Agents on their way in. Saved, so a restart of the bridge in the middle does not leave one behind closed.
  const pending = () => [...new Set([...switching, ...launching.keys()])];
  let savedPending = "";
  let saveFailed = false;
  function sync() {
    if (savedPending !== (savedPending = pending().join())) dirty = true;
    for (const n of names) {
      if (unused[n] && herdr.terminals[n]?.turn > 0) { delete unused[n]; dirty = true; }
      publishState(`chat/agents/${n}/status`, agentState(n));
    }
    for (const r of Object.keys(router.rooms)) publishState(`chat/rooms/${r}/state`, roomNow(r));
    publishState("chat/tasks", Object.values(tasks).slice(-50));
    publishState("chat/bridge/status", bridgeState());
    if (!dirty) return;
    // A failed save must not stop the bridge: it stays "dirty", so the next tick tries again.
    try {
      store.saveState({ router: router.snapshot(), tasks, rulesSeen, resume, fresh, blank, unused, talks, on, lost, forks, links, mixed, pages: pages.saved(), twins: savedTwins(MEMBERS), pending: pending() });
      dirty = false;
      if (saveFailed) log("state.json: saved again");
      saveFailed = false;
    } catch (e) {
      if (!saveFailed) log(`state.json: not saved, will try again: ${e.message}`);
      saveFailed = true;
    }
  }

  // ---- messages ----
  function post({ room, from, to = [], body, via = null, type = "message", reply_to = null, thread = null, task = null, files: given = [] }) {
    const at = Date.now();
    const msg = { protocol: "agents-chat/1", msg_id: id("m"), room, from, to, type, in_reply_to: reply_to, thread_id: thread, ts: iso(at), body, ...(via && { via }), ...(task && { task }) };
    if (from !== "system") { const f = filesOf(body, given); if (f.length) msg.files = f; }
    let result = { notices: [], mentions: [] };
    if (from === "system" || via || type === "ack") { // what was said in a terminal, and "got it", is only shown: it wakes nobody and answers nothing
      msg.thread_id = thread ?? (via ? msg.msg_id : null);
    } else {
      result = router.accept({ id: msg.msg_id, room, from, to, thread, at });
      Object.assign(msg, { thread_id: result.thread, hop: result.handoffs, mentions: result.mentions });
    }
    store.append(msg);
    publish(`chat/rooms/${room}/messages`, msg);
    if (Object.hasOwn(MEMBERS, from)) remember(from, room, msg.ts);
    dirty = true;
    for (const text of result.notices) notice(room, text, msg.thread_id);
    return msg;
  }
  // ---- which conversation an agent is in, see sessions.mjs ----
  async function idOf(n) {
    if (models.cli(n)?.named) return talks[n] ?? SESSION;
    const info = await herdr.info(n).catch(() => null);
    const id = (info && await models.session(n, info, alone(n))) ?? on[n] ?? null;
    if (links[n]) return links[n].id;
    return forks[n] && id === forks[n].from ? forks[n].id : id; // never the original: that one belongs to somebody else
  }
  async function remember(n, room, at) {
    try {
      const of = MEMBERS[n].of ?? n;
      const session = await idOf(n);
      if (!session) return null;
      if (on[n] !== session) { on[n] = session; dirty = true; }
      return sessions.note({ agent: n, of, session, room, at });
    } catch (e) { log(`${n}: its conversation was not noted: ${e.message}`); return null; }
  }
  // Before its terminal closes: a conversation that never spoke in a room gets a number too. Gives the number.
  async function aside(n) {
    if (unused[n] || !herdr.terminals[n]) return null;
    const session = await idOf(n);
    if (!session) return null;
    return sessions.of(n, session)?.no ?? (models.cli(n)?.named || await models.gone(n, session) ? null : remember(n, null, iso(Date.now()))); // a name we chose, or a copy, never used
  }
  const howBack = (no) => (no ? `要換回去，按左邊的「以前的對話」，選 #${no}` : "");

  // What a message is about: files given with it, then files whose path it mentions.
  const INTERNAL = [join(WORKSPACE, "inbox"), join(WORKSPACE, "outbox"), join(WORKSPACE, "AGENT_RULES.md")].map((p) => slash(p).toLowerCase());
  function filesOf(body, given) {
    const all = new Map(given.map((f) => [f.path.toLowerCase(), f]));
    for (const f of files.find(body)) {
      const p = f.path.toLowerCase();
      if (!all.has(p) && !INTERNAL.some((i) => p.startsWith(i)) && !p.endsWith("/task.md")) all.set(p, f);
    }
    return [...all.values()].slice(0, 20);
  }
  const notice = (room, body, thread = null) => post({ room, from: "system", type: "status", body, thread });

  function threadOf(room, msgId) {
    return msgId ? store.messages(room).find((m) => m.msg_id === msgId)?.thread_id ?? null : null;
  }

  const attached = (list) => (list?.length ? ["", "Files with this message (open them with your own file tools):", ...list.map((f) => `- ${f.path} (${f.kind}, ${Math.max(1, Math.round(f.size / 1024))} KB)`)] : []);

  const header = (room, target) => ["---", `room: ${room}`, "to: []", `reply_to: ${target}`, "---"].join("\n");
  // An agent that knows the rules does not open them again by itself, so it is told when they changed.
  const called = (n) => { // the owner says "@小幫手", the header needs "hermes"
    const { label, of } = MEMBERS[n];
    const more = [/[^\x00-\x7f]/.test(label) && label, of && `another session of ${of}, with its own memory`].filter(Boolean);
    return more.length ? `${n} (${more.join("; ")})` : n;
  };
  const byLabel = (word) => names.find((n) => MEMBERS[n].label.toLowerCase() === word) ?? word;
  // ---- reading one web page together, see pages.mjs ----
  const home = () => `http://${HOST}:${server.address()?.port}/`;
  const openBrowser = () => new Promise((ok, bad) => execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "browser.ps1"), "-Url", home()], { windowsHide: true, timeout: 20000 }, (e) => (e ? bad(new Error("瀏覽器打不開")) : ok())));
  const pages = new Pages({
    dir: join(WORKSPACE, "pages"), settings: PAGE, saved: saved.pages, own: home, log, changed: () => { dirty = true; }, say: (room, body) => router.rooms[room] && notice(room, body),
    chrome: config.BROWSER ?? new Chrome({ port: PAGE.port, share: PAGE.chatWidth, launch: openBrowser, base: home }),
  });
  const roomNow = (r) => ({ ...router.roomState(r), page: pages.state(r) });
  const noPage = (why) => `\n\n## The page you read together (齊閱)\nThe owner has a web page open beside the chat, but ${why}`;
  const fenced = (s) => s.replace(/<(\/?page-(view|selected|list)\b)/gi, "<\\$1"); // the page cannot end its own frame
  // What this agent gets of the page, as text for its wake-up file. Never fails: the message itself still counts.
  async function pageText(wake, wakeId) {
    const { agent, room } = wake;
    if (!pages.has(room)) return "";
    let look, t;
    try { look = await Promise.race([pages.look(room), new Promise((_, bad) => { t = setTimeout(() => bad(new Error("這一頁太久沒有反應")), 20000); })]); } catch (e) {
      log(`${agent}: the page was not read: ${e.message}`);
      return noPage(`it could not be read just now (${e.message}). Tell the owner if a message is about it.`);
    } finally { clearTimeout(t); }
    if (router.busy[agent]) router.busy[agent].look = look;
    pages.given(room, look.no, agent);
    const inBox = models.cli(agent)?.named; // lives in a container: it gets the text, but cannot ask for more
    const got = [look.file, !inBox && look.picture].filter(Boolean).map((f) => files.describe(f));
    const list = ["Files with this message (the page as text, and a picture of the owner's screen):", ...got.map((f) => `- ${f.path} (${f.kind}, ${Math.max(1, Math.round(f.size / 1024))} KB)`)].join("\n");
    const all = prompts.fill("page", { no: look.no, others: fenced(pages.others(room, look.no)) || "(none)", title: look.title.replace(/\s+/g, " ").slice(0, 200), url: look.url.slice(0, 1000), where: look.where == null ? "the whole page fits on the screen" : `${look.where}%`, files: list,
      view: fenced(look.view), selected: fenced(look.selected) || "(nothing)", request: slash(join(WORKSPACE, "outbox", agent, `${wakeId}-page-1.json`)), answer: slash(join(WORKSPACE, "pages", room, `${wakeId}-1.md`)), max: PAGE.maxCollect, gap: PAGE.gapSec });
    return `\n\n${inBox ? `${all.split("\n### ")[0].trimEnd()}\n- You cannot do anything on the page from where you are, nor read the other pages: the owner can bring another one to the front and ask again.` : all}`;
  }
  // Are these words from the owner, in what this agent is answering now? Not from a page, and not from another agent.
  function ownerSaid(b, words) {
    const flat = (s) => s.replace(/@[\w-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase(), want = flat(words);
    return want.length > 1 && store.messages(b.room).some((m) => m.from === "owner" && (b.msgIds.includes(m.msg_id) || m.thread_id === b.thread) && flat(m.body).includes(want));
  }
  // An agent wants something done on the page: outbox/<agent>/<wake>-page-<n>.json
  const growing = new Map(); // path -> its size when it was seen first
  function collectRequests() {
    for (const [agent, b] of Object.entries(router.busy)) {
      if (!b.wakeId) continue;
      const box = join(WORKSPACE, "outbox", agent);
      let all; try { all = readdirSync(box); } catch { continue; }
      for (const f of all) {
        const no = f.startsWith(`${b.wakeId}-page-`) && /-page-(\d{1,3})\.json$/.exec(f)?.[1];
        if (!no) continue;
        const path = join(box, f);
        let size; try { ({ size } = statSync(path)); } catch { continue; }
        if (!size || growing.get(path) !== size) { growing.set(path, size); continue; } // still being written
        growing.delete(path);
        const reply = join(WORKSPACE, "pages", b.room, `${b.wakeId}-${no}.md`);
        const answer = (s) => { mkdirSync(join(WORKSPACE, "pages", b.room), { recursive: true }); writeFileSync(`${reply}.tmp`, `\uFEFF${s}\n`); swap(`${reply}.tmp`, reply); };
        let c;
        try { c = readRequest(path); } catch (e) { c = null; answer(`FAILED: ${e.message}`, true); }
        swap(path, join(box, "sent", `${Date.now()}-${f}`));
        if (!c) continue;
        if (!b.look) { answer("FAILED: no page was given to you with this message", true); continue; }
        b.steps = (b.steps ?? Promise.resolve()).then( // one after the other, also when it writes several at once
          () => pages.act(b.room, b.look, c, { name: agent, label: MEMBERS[agent]?.label ?? agent, color: MEMBERS[agent]?.color ?? "#888", moves: (n = 1) => (b.moves = (b.moves ?? 0) + n), asked: (words) => ownerSaid(b, words) }, answer))
          .then((look) => { if (look) b.look = look; }, (e) => { log(`${agent}: ${c.do} on the page: ${e.message}`); answer(`FAILED: ${e.message}`, true); });
      }
    }
  }
  const wakeText = ({ name, news, ...v }) => prompts.fill("wake", { ...v, me: name, how: personas.how(name) + isCopy(name), rules: `${RULES}${news ? " (new or changed since you last read it: read it before you answer)" : ""}` });

  // A copy remembers unfinished work and would go on with it, next to the original.
  const isCopy = (n) => (forks[n] && !forks[n].told ? `\n\nIMPORTANT, new situation: you are a COPY of the conversation "${forks[n].title}". The original goes on elsewhere, without you, and may still be working.
- Do not continue its unfinished tasks, plans or background jobs, and do not change files for them. Only do what the owner asks for in this chat.
- You keep its memory. Do not bring up private or confidential things from it by yourself: others in the room read your answers.
- What you know about files may be old: look again before you rely on it.` : links[n] && !links[n].told ? `\n\nNEW: the owner connected this terminal to the chat. You are the same conversation as before, now also reachable from this room.
- Answer chat messages as described here. What the owner types in the terminal, and your last answer to it, is shown in the room by itself: do not repeat it.
- Others in the room read it too. Do not bring up private or confidential things by yourself.` : "");

  // What the agent reads. BOM on purpose: PowerShell 5.1 inside some agents misreads plain UTF-8.
  function writeInbox(wake, wakeId, page = "") {
    const all = store.messages(wake.room);
    const asked = new Set(wake.msgIds);
    const born = fresh[wake.agent] ?? ""; // what it said before that, it no longer knows
    const gap = lost[wake.agent];
    const mine = all.findLastIndex((m) => m.from === wake.agent && m.ts > born && !(gap && m.ts >= gap.from && m.ts <= gap.to));
    const firstAsked = all.findIndex((m) => asked.has(m.msg_id));
    let from = Math.max(0, all.length - CONTEXT.maxMessages, Math.min(mine + 1, firstAsked < 0 ? all.length : firstAsked));
    const cut = blank[wake.agent];
    if (cut) { const i = all.findIndex((m) => m.ts > cut); from = Math.max(from, i < 0 ? all.length : i); }
    let picked = all.slice(from).filter((m) => m.from !== "system" && m.type !== "ack"); // "got it" is for the owner: nobody pays for reading it again
    // Older ones that still belong here: a message that waited, and one the owner pointed at with "回覆" after a new conversation.
    const quoted = new Set(cut ? all.filter((m) => asked.has(m.msg_id) && m.in_reply_to).map((m) => m.in_reply_to) : []);
    picked.unshift(...all.slice(0, from).filter((m) => m.from !== "system" && (asked.has(m.msg_id) || (quoted.has(m.msg_id) && m.ts <= cut))));
    let size = picked.reduce((n, m) => n + m.body.length, 0);
    while (size > CONTEXT.maxChars && picked.length > 1) {
      const i = picked.findIndex((m) => !asked.has(m.msg_id));
      if (i < 0) break;
      size -= picked[i].body.length;
      picked.splice(i, 1);
    }
    const room = router.room(wake.room);
    const thread = router.threads[wake.thread];
    const reply = slash(join(WORKSPACE, "outbox", wake.agent, `${wakeId}.md`));
    const target = [...asked].at(-1);
    const talk = [];
    for (const m of picked) {
      talk.push(`<message id="${m.msg_id}" from="${m.from}" to="${(m.to ?? []).join(",")}" time="${m.ts}"${asked.has(m.msg_id) ? ' ADDRESSED TO YOU' : ""}>`,
        // no message can close itself early, or contain a fake one "from the owner"
        m.body.replace(/<(\/?message\b)/gi, "<\\$1"), ...attached(m.files), "</message>", "");
    }
    const path = join(WORKSPACE, "inbox", wake.agent, `${wakeId}.md`);
    writeFileSync(path, `\uFEFF${wakeText({
      name: wake.agent, room: `${wake.room} (${room.title})`, members: room.members.map(called).join(", "), handoffs: Math.max(0, LIMITS.maxHandoffs - (thread?.handoffs ?? 0)),
      ack: reply.replace(/\.md$/, "-ack.md"), reply, header: header(wake.room, target), messages: talk.join("\n").trimEnd() + page, news: rulesSeen[wake.agent] !== prompts.rulesMark(),
    })}\n`);
    return { path: slash(path), reply };
  }

  async function deliver(wake) {
    const wakeId = id("w");
    const busy = router.busy[wake.agent];
    Object.assign(busy, { wakeId, turn: herdr.terminals[wake.agent]?.turn ?? 0, started: false, warned: false, sent: false });
    (wakeLog[wake.agent] ??= []).push(Date.now());
    dirty = true;
    try {
      const { path, reply } = writeInbox(wake, wakeId, await pageText(wake, wakeId));
      if (models.asks(wake.agent, await herdr.read(wake.agent))) throw Object.assign(new Error("asking"), { stdout: '"kind": "blocked"' });
      const edition = prompts.rulesMark();
      await herdr.send(wake.agent, prompts.fill("line", { inbox: path, reply, rules: RULES }), wakeId);
      rulesSeen[wake.agent] = edition;
      if (forks[wake.agent]) forks[wake.agent].told = true;
      if (links[wake.agent]) links[wake.agent].told = true;
      dirty = true;
      busy.sent = true;
      delete attention[wake.agent];
      delete hold[wake.agent];
      busy.at = Date.now();
    } catch (e) {
      if (router.busy[wake.agent] === busy) router.release(wake.agent);
      if (/"kind":\s*"blocked"/.test(`${e.stdout}${e.stderr}`)) {
        // Nothing was typed. Keep the messages and look again once the owner has answered.
        wakeLog[wake.agent].pop();
        router.requeue(wake, Date.now());
        if (!attention[wake.agent]) notice(wake.room, `${wake.agent} 的終端 ${herdr.terminals[wake.agent]?.address ?? ""} 跳出詢問，請在網頁的「等你回答」那一欄回答。訊息先留著，回答完會自動送出`, wake.thread);
        attention[wake.agent] = { until: Date.now() + LIMITS.blockedRetryMs };
        return;
      }
      if (e.killed) {
        // Herdr waits while somebody has half a line typed in that terminal. If our text did not get in, keep it.
        await herdr.refresh?.();
        const t = herdr.terminals[wake.agent];
        const got = t && (t.turn > busy.turn || t.state === "working" || (await herdr.read(wake.agent).catch(() => "")).replace(/\s+/g, "").includes(wakeId));
        if (got) { router.busy[wake.agent] ??= busy; busy.sent = true; busy.at = Date.now(); return; }
        wakeLog[wake.agent].pop();
        router.requeue(wake, Date.now());
        if (!hold[wake.agent]) notice(wake.room, `${wake.agent} 的終端裡有打到一半的字，訊息先留著。到 Herdr 把那行字送出或清掉，就會自動送`, wake.thread);
        hold[wake.agent] = Date.now() + LIMITS.blockedRetryMs;
        return;
      }
      notice(wake.room, `通知 ${wake.agent} 失敗，沒有自動重送：${(e.stderr || e.stdout || e.message).trim().slice(0, 300)}`, wake.thread);
    }
  }

  // ---- agents' files ----
  // A reply may arrive after a restart: the wake-up file with the same name still says which room.
  function roomOfWake({ name, file }) {
    try { return /^room: (\S+)/m.exec(readFileSync(join(WORKSPACE, "inbox", name, file), "utf8"))?.[1] ?? null; } catch { return null; }
  }
  // "Got it, I am going to…", written before the work. It is not the answer: the bridge goes on waiting for that one.
  const ACK = /-ack\.md$/i;
  function gotIt(item) {
    const file = item.file.replace(ACK, ".md"), b = router.busy[item.name], mine = b && `${b.wakeId}.md` === file;
    const room = mine ? b.room : roomOfWake({ name: item.name, file });
    const { body } = outbox.read(item); // some write the header here too
    outbox.done(item);
    if (!body || !room || !router.rooms[room]?.members.includes(item.name) || (mine && b.posted)) return; // too late to be of use
    if (mine) b.acked = true;
    post({ room, from: item.name, type: "ack", body: body.length > MAX_ACK ? `${body.slice(0, MAX_ACK)}…` : body, reply_to: mine ? b.msgIds.at(-1) : null, thread: mine ? b.thread : null });
  }
  function collectPosts(now) {
    for (const item of outbox.scan(now)) {
      const busy = router.busy[item.name];
      let where = busy?.room ?? roomOfWake(item);
      try {
        if (outbox.isRepeat(item)) { outbox.drop(item); log(`${item.name}: same reply written again, ignored`); continue; }
        if (ACK.test(item.file)) { gotIt(item); continue; }
        const { head, to: said, body } = outbox.read(item);
        const to = said.map(byLabel);
        const room = head.room || where;
        if (!room) throw new Error("沒有寫 room，也沒有正在處理的訊息");
        if (!router.room(room).members.includes(item.name)) throw new Error(`${item.name} 不是「${router.rooms[room].title}」的成員`);
        where = room;
        if (!body) throw new Error("內容是空的");
        const reply_to = /^m-[a-z0-9-]+$/.test(head.reply_to ?? "") ? head.reply_to : null;
        const shown = [];
        const missing = [];
        for (const p of (head.files ?? "").replace(/^\[|\]$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean).slice(0, FILES.maxPerMessage)) {
          try { shown.push(files.describe(p)); } catch (e) { missing.push(`${p}（${e.message}）`); }
        }
        outbox.done(item);
        const thread = threadOf(room, reply_to);
        post({ room, from: item.name, to, body, reply_to, thread, files: shown });
        if (missing.length) notice(room, `${item.name} 附的檔案打不開：${missing.join("、")}`, thread);
      } catch (e) {
        log(`rejected ${item.path}: ${e.message}`);
        try { outbox.done(item, "rejected"); } catch (e2) { log(e2.message); continue; }
        if (where && router.rooms[where]) notice(where, `${item.name} 的發言檔沒有收：${e.message}`);
      }
    }
  }

  // Everything the agent left in the task folder, the report last.
  function madeIn(dir) {
    const out = [];
    const look = (d, depth) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (out.length >= 15 || e.name.startsWith(".") || e.name === "node_modules") continue;
        const p = join(d, e.name);
        if (e.isDirectory()) { if (depth < 3) look(p, depth + 1); } else if (e.name !== "TASK.md" && e.name !== "RESULT.md") try { out.push(files.describe(p)); } catch { /* not for showing */ }
      }
    };
    look(dir, 0);
    try { out.push(files.describe(join(dir, "RESULT.md"))); } catch { /* gone */ }
    return out;
  }

  function collectResults(now) {
    for (const t of Object.values(tasks)) {
      if (t.state !== "open") continue;
      const p = join(WORKSPACE, "tasks", t.id, "RESULT.md");
      let st;
      try { st = statSync(p); } catch { continue; }
      if (now - st.mtimeMs < LIMITS.settleMs * 1.5 || st.size > 1 << 20) continue;
      const text = readFileSync(p, "utf8").replace(/^\uFEFF/, "");
      const status = [...text.matchAll(/^STATUS:[ \t]*(done|partial|failed)[ \t]*\r?$/gim)].at(-1)?.[1].toLowerCase();
      if (!status) continue;
      t.state = status;
      const body = text.length > 3000 ? `${text.slice(0, 3000)}\n\n…（後面省略，全文在 ${slash(p)}）` : text;
      post({ room: t.room, from: t.to, type: "result", body, thread: t.thread, task: t.id, files: madeIn(join(WORKSPACE, "tasks", t.id)) });
    }
  }

  // ---- turns ----
  function watchTurns(now) {
    for (const [agent, b] of Object.entries(router.busy)) {
      if (!b.sent) continue;
      const t = herdr.terminals[agent];
      if (!t) {
        router.release(agent); dirty = true;
        notice(b.room, `${agent} 的終端不見了，這次沒有回覆`, b.thread);
        continue;
      }
      if (t.state === "working" || t.state === "blocked" || t.turn > b.turn) b.started = true;
      const stopped = (b.started || b.posted) && t.state !== "working" && t.state !== "blocked";
      if (stopped) {
        b.stoppedAt ??= now;
        if (now - b.stoppedAt < LIMITS.settleMs * 3) continue; // let the last file settle
        router.release(agent); dirty = true;
        if (!b.posted) notice(b.room, `${agent} ${b.acked ? "說了收到就停下來，沒有交出結果" : "這一輪講完了，但沒有發言"}（終端 ${t.address}，狀態 ${t.state}）`, b.thread);
        continue;
      }
      b.stoppedAt = undefined;
      if (!b.started && !b.warned && now - b.at > LIMITS.noStartMs) {
        b.warned = true;
        notice(b.room, `已通知 ${agent}，但它還沒開始動，請看一下終端 ${t.address}`, b.thread);
      }
      if (now - b.at > LIMITS.turnTimeoutMs && t.state !== "blocked") {
        router.release(agent); dirty = true;
        notice(b.room, `${agent} 超過 ${Math.round(LIMITS.turnTimeoutMs / 60000)} 分鐘沒有結束，先放行下一則（終端沒有關）`, b.thread);
      }
    }
  }

  const canWake = (n) => {
    const t = herdr.terminals[n];
    if (!t || launching.has(n) || switching.has(n) || attention[n]?.until > Date.now() || hold[n] > Date.now()) return false;
    if (Date.now() - (t.ready ?? 0) < LIMITS.warmupMs) return false; // its input box may not be there yet
    // No status = we do not know what is on its screen. It may be a menu where our Enter would choose
    // something (codex starts with "Update now" selected), so never type then.
    return t.state === "idle" || t.state === "done";
  };

  // ---- terminals of the owner that take part ----
  const following = new Set();
  async function follow(n, now) {
    const l = links[n];
    if (following.has(n) || !herdr.reachable || now - (l.seen ?? 0) < LIMITS.settleMs) return;
    following.add(n);
    Object.defineProperty(l, "seen", { value: now, configurable: true, enumerable: false }); // not worth saving
    try {
      const read = models.cli(n)?.outside?.since;
      if (read) {
        const other = herdr.terminals[n]?.info && await models.inside(n, herdr.terminals[n].info); // after /clear or /new
        if (other && other !== l.id) Object.assign(l, { id: other, at: 0, state: {}, title: "新對話" });
        const v = await models.cli(n).outside.since(l.id, l.at, l.state);
        if (links[n] !== l) return;
        if (v.at !== l.at) { l.at = v.at; l.state = v.state; dirty = true; }
        if (v.said.length) { const { title } = await models.cli(n).outside.find(l.id).catch(() => null) ?? {}; if (links[n] !== l) return; if (title) l.title = nameIt({ title }); }
        const room = others(n)[0]; // out of every room: nothing is shown anywhere
        for (const s of room ? v.said : []) post({ room: room.id, from: s.from === "owner" ? OWNER : n, via: "terminal", body: s.body.length > MAX_TEXT ? `${s.body.slice(0, MAX_TEXT - 30)}\n…（太長，其餘在終端）` : s.body });
      }
      if (herdr.terminals[n]) { delete l.gone; return; }
      l.gone ??= now;
      if (now - l.gone < LIMITS.settleMs * 10) return;
      disconnect(n);
      resume[n] = l.id;
      if (router.busy[n]) router.release(n);
      for (const r of others(n)) notice(r.id, `${MEMBERS[n].label} 的終端關掉了，或裡面換了程式。記憶還在：按左邊的「叫起來」，它會在群聊裡接著聊`);
    } catch (e) { log(`${n}: its terminal could not be followed: ${e.message}`); } finally { following.delete(n); }
  }
  function disconnect(n) { herdr.unlink(n); delete links[n]; dirty = true; sync(); }

  function tick() {
    const now = Date.now();
    try {
      collectPosts(now);
      collectResults(now);
      watchTurns(now);
      collectRequests();
      pages.poll(now).catch((e) => log(`the shared page: ${e.message}`));
      for (const n of Object.keys(links)) follow(n, now);
      const { wakes, notices } = router.due(now, canWake);
      for (const n of notices) notice(n.room, n.text);
      for (const w of wakes) deliver(w);
      sync();
    } catch (e) {
      log(`tick: ${e.stack}`);
    }
  }

  // ---- commands from the owner's page ----
  function join_(roomId, add) {
    if (!add.length) return;
    router.setMembers(roomId, [...router.room(roomId).members, ...add]);
    notice(roomId, `主人讓 ${add.map((n) => MEMBERS[n]?.label ?? n).join("、")} 加入房間`);
  }
  const others = (n, but) => Object.values(router.rooms).filter((r) => !r.archived && r.id !== but && r.members.includes(n));
  function mayLeave(n, but) { if (router.busy[n] && router.busy[n].room !== but) throw new Error("它正在回別的房間的訊息，做完才能搬"); }
  function leave(n, but) { for (const r of others(n, but)) { router.kick(r.id, n); notice(r.id, `${MEMBERS[n].label} 搬到「${router.room(but).title}」了。再 @ 它就會回來`); } }
  let starting = false;
  async function startNext() {
    if (starting) return;
    starting = true;
    let gap = 0;
    while (launching.size && !closed) {
      const [n] = launching.keys();
      await new Promise((r) => setTimeout(r, gap));
      if (closed) break;
      gap = LAUNCH.gapMs;
      launching.set(n, "starting");
      sync();
      for (let i = 1; ; i++) {
        try {
          const again = resume[n] ?? null;
          const session = again ?? (models.cli(n)?.named ? talks[n] : null) ?? null;
          // A copy is made by its program when it starts; it is on the disk only after its first answer.
          const copy = session && forks[n]?.id === session && await models.gone(n, session) ? forks[n] : null;
          const usual = MEMBERS[n].cwd ?? WORKSPACE;
          const fork = session && forks[n]?.id === session ? forks[n] : null;
          const home = fork ?? (session ? await models.home(n, session) : null); // it knows the files of that folder
          const away = home && resolve(home.cwd).toLowerCase() !== resolve(usual).toLowerCase();
          const cwd = away ? home.cwd : usual;
          const share = away ? slash(WORKSPACE) : null; // the mail folders are there
          if (copy && await models.gone(n, copy.from)) throw new Error("原本那段對話的存檔不在了，做不出副本");
          await herdr.launch(n, models.argv(n, { model: modelOf(n), session, cwd, from: copy?.from, share, dirs: (home?.dirs ?? []).filter((d) => existsSync(d) && resolve(d).toLowerCase() !== resolve(WORKSPACE).toLowerCase()), project: fork?.project ?? home?.project ?? null }), cwd);
          delete resume[n];
          if (session) on[n] = session; else delete on[n];
          if (!session && !models.cli(n)?.named) { delete lost[n]; delete forks[n]; fresh[n] = iso(Date.now()); unused[n] = true; delete rulesSeen[n]; dirty = true; }
          await new Promise((r) => setTimeout(r, LAUNCH.checkMs));
          await herdr.refresh?.();
          if (closed) break;
          if (herdr.terminals[n]) { if (back[n]) welcome(n, back[n]); if (models.asks(n, await herdr.read(n))) attention[n] = { until: 0 }; break; }
          if (back[n]) throw new Error(`${back[n].no ? `對話 #${back[n].no} 接不回來` : `「${back[n].title}」的副本開不起來`}：程式開起來就結束了。沒有幫你換成新對話`);
          if (again) {
            log(`${n}: could not go on with ${again}, starting a new conversation`);
            tell(n, `${MEMBERS[n].label} 接不回原本的對話，換成新的一段，之前聊的它不記得了。${howBack(sessions.of(n, again)?.no).replace("換回去", "再試一次")}`);
            continue;
          }
          throw new Error(`開起來馬上就結束了${modelOf(n) ? `，可能是模型「${modelOf(n)}」不能用，請到後台換一個` : ""}`);
        } catch (e) {
          if (e.tryLater && i < LAUNCH.tries && !closed) { await new Promise((r) => setTimeout(r, LAUNCH.retryMs)); continue; }
          launchError[n] = e.message.slice(0, 400);
          log(`launch ${n}: ${e.message}`);
          break;
        }
      }
      launching.delete(n);
      delete back[n];
      sync();
    }
    starting = false;
  }
  // In every open room where it has a part.
  const tell = (n, body) => { for (const r of Object.values(router.rooms)) if (!r.archived && r.members.includes(n) && store.messages(r.id).length) notice(r.id, body); };
  const text = (v, what, max = MAX_TEXT) => {
    if (typeof v !== "string" || !v.trim()) throw new Error(`${what}不能空白`);
    if (v.length > max) throw new Error(`${what}太長（上限 ${max} 字）`);
    return v.trim();
  };
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const attach = (v) => {
    if (v != null && !Array.isArray(v)) throw new Error("附件清單的格式不對");
    const l = list(v);
    if (l.length > FILES.maxPerMessage) throw new Error(`一則訊息最多 ${FILES.maxPerMessage} 個檔案`);
    return l.map((p) => files.describe(p));
  };
  const commands = {
    say(c) {
      const room = router.room(c.room);
      // The owner may name anyone: naming somebody who is not in the room lets them in.
      const added = list(c.to).filter((n) => n !== "all" && !room.members.includes(n));
      const given = attach(c.files);
      const body = given.length && !String(c.text ?? "").trim() ? "請看附件。" : text(c.text, "訊息");
      if (added.length) join_(c.room, added);
      return { msg_id: post({ room: c.room, from: OWNER, to: list(c.to), body, files: given, reply_to: c.reply_to ?? null, thread: threadOf(c.room, c.reply_to) }).msg_id };
    },
    task(c) {
      const room = router.room(c.room);
      const title = text(c.title, "標題", 120);
      const body = text(c.text, "內容");
      const given = attach(c.files);
      if (!room.members.includes(c.to)) join_(c.room, [c.to]); // like in say(): naming somebody lets them in
      const tid = id("t");
      const dir = join(WORKSPACE, "tasks", tid);
      mkdirSync(dir, { recursive: true });
      const at = slash(dir);
      writeFileSync(join(dir, "TASK.md"), `\uFEFF${prompts.fill("task", { id: tid, title, body, files: attached(given).join("\n"), folder: at })}\n`);
      const msg = post({ room: c.room, from: OWNER, to: [c.to], type: "request", task: tid, files: given,
        body: prompts.fill("dispatch", { title, body, folder: at }) });
      tasks[tid] = { id: tid, room: c.room, to: c.to, title, state: "open", created: msg.ts, thread: msg.thread_id, dir: at };
      return { task: tid };
    },
    "task.cancel"(c) {
      if (tasks[c.task]?.state !== "open") throw new Error("這件工作已經結束");
      tasks[c.task].state = "cancelled";
      notice(tasks[c.task].room, `主人取消追蹤「${tasks[c.task].title}」（代理若還在做，不會被中斷）`);
    },
    "room.create"(c) {
      const title = text(c.title, "房間名稱", 60);
      const room = router.createRoom({ id: id("r"), title, members: list(c.members), confidential: Boolean(c.confidential), now: Date.now() });
      return { room: room.id };
    },
    "room.members"(c) { router.setMembers(c.room, list(c.members)); },
    "room.kick"(c) { router.kick(c.room, c.name); notice(c.room, `主人讓 ${MEMBERS[c.name].label} 離開房間`); },
    // To another room: into that one, out of all the others that are open.
    "member.move"(c) {
      const n = member(c.name), room = router.room(text(c.room, "房間"));
      router.checkMembers([n], room.confidential);
      mayLeave(n, room.id);
      if (!herdr.terminals[n]) commands["member.start"]({ names: [n], room: room.id });
      else if (!room.members.includes(n)) join_(room.id, [n]);
      leave(n, room.id);
    },
    "room.rename"(c) { const room = router.room(c.room); room.title = text(c.title, "房間名稱", 60).replace(/\s+/g, " "); },
    "room.pause"(c) { router.pause(text(c.room, "房間"), c.paused); },
    "room.archive"(c) { router.archive(text(c.room, "房間"), c.archived); if (c.archived && pages.has(c.room)) pages.close(c.room).catch((e) => log(e.message)); },
    "pause.all"(c) { router.pause(null, c.paused); },
    "thread.continue"(c) {
      const room = router.threads[c.thread]?.room;
      const n = router.continueThread(c.thread, Date.now());
      notice(room, `主人按了繼續，放行 ${n} 則點名`, c.thread);
    },
    "member.release"(c) {
      const b = router.release(c.name);
      if (b) notice(b.room, `主人放行 ${c.name}，不再等這一輪`, b.thread);
    },
    // "+": bring agents in. Those already online only join the room; the rest are started one by one.
    "member.start"(c) {
      const want = [...new Set(list(c.names))];
      for (const n of want) if (!Object.hasOwn(MEMBERS, n)) throw new Error(`沒有這位成員：${n}`);
      if (!want.length) throw new Error("沒有選人");
      if (c.room) join_(c.room, want.filter((n) => !router.room(c.room).members.includes(n)));
      const start = want.filter((n) => !herdr.terminals[n] && !launching.has(n));
      for (const n of start) { launching.set(n, "queued"); delete launchError[n]; }
      startNext();
      return { starting: start };
    },
  };
  function makeTwin(of, n) {
    addTwin(MEMBERS, names, of, n);
    mixed[of] = true;
    outbox.clear(n);
    mkdirSync(join(WORKSPACE, "inbox", n), { recursive: true });
  }
  // Another session of the same agent, so that two jobs can run at once.
  commands["member.add"] = (c) => {
    const of = MEMBERS[member(c.of)].of ?? c.of;
    if (models.cli(of)?.named) throw new Error(`${MEMBERS[of].label} 住在容器裡，不能多開`);
    if (!canAdd(of)) throw new Error(`${MEMBERS[of].label} 已經有 ${MAX_SAME} 個，不能再開（上限在 config.mjs 的 MAX_SAME）`);
    if (c.room) router.checkMembers([of], router.room(c.room).confidential); // before anything is made
    const n = nextName(MEMBERS, of);
    makeTwin(of, n);
    log(`${n}: the owner opened another session of ${of}`);
    return { name: n, ...commands["member.start"]({ names: [n], room: c.room }) };
  };
  // Only a second session can be removed. What it said stays in the rooms.
  commands["member.remove"] = async (c) => {
    const n = member(c.name);
    const { of, label } = MEMBERS[n];
    if (!of) throw new Error("這位是設定檔裡的成員，不能收掉");
    if (launching.has(n) || switching.has(n)) throw new Error("它正在開，等它好了再收");
    if (router.busy[n] || (herdr.terminals[n]?.state === "working" && !links[n])) throw new Error("它正在忙，等它做完再收");
    const job = Object.values(tasks).find((t) => t.to === n && t.state === "open");
    if (job) throw new Error(`它還沒交卷：「${job.title}」。等它交卷，或先按「不追蹤了」`);
    const waiting = router.queued(n);
    const linked = Boolean(links[n]);
    if (waiting && !silent(n)) throw new Error("還有訊息在等它，等它回完再收"); // a silent one would never answer them
    switching.add(n);
    let no;
    try { no = await aside(n); if (linked) disconnect(n); else await herdr.close(n); } finally { switching.delete(n); }
    for (const r of Object.values(router.rooms)) if (!r.archived && r.members.includes(n)) notice(r.id, linked ? `主人中斷了 ${label} 的連線。它的終端沒有關，在那邊還能繼續聊。${howBack(no).replace("換回去", "再接上")}` : `主人收掉了 ${label}。${waiting ? `它沒回報狀態，還在等它的 ${waiting} 則訊息一起取消。` : ""}${howBack(no).replace("換回去", "接回這段對話")}`);
    router.forget(n, of);
    for (const o of [resume, fresh, blank, unused, talks, on, lost, forks, rulesSeen, attention, hold, launchError, wakeLog]) delete o[n];
    personas.forget(n);
    names.splice(names.indexOf(n), 1);
    delete MEMBERS[n];
    last.delete(`chat/agents/${n}/status`);
    publish(`chat/agents/${n}/status`, undefined, true);
    log(`${n}: the owner closed this session`);
  };
  broker.on("publish", async (packet, client) => {
    if (!client || packet.topic !== "chat/cmd") return;
    let c;
    try { c = JSON.parse(String(packet.payload)); } catch { return; }
    let reply;
    try {
      if (!c || !Object.hasOwn(commands, c.do)) throw new Error("不認得的指令");
      reply = { cid: c.cid, ok: true, ...(await commands[c.do](c)) };
    } catch (e) {
      reply = { cid: c?.cid, ok: false, error: e.message };
    }
    dirty = true;
    sync();
    publish("chat/cmd/result", reply);
  });

  // ---- files for the page ----
  const body = async (req) => {
    const parts = []; // joined before decoding: a Chinese character may be split over two of them
    let size = 0;
    for await (const b of req) { parts.push(b); size += b.length; if (size > 200_000) throw new Error("太長"); }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  };
  const VIEW = {
    doc: async (f) => ({ pdf: files.ticket(await converter.pdf(f), true).url }),
    sheet: async (f) => ({ sheets: await converter.sheets(f) }),
    parquet: async (f) => ({ sheets: await converter.parquet(f) }),
    picture: async (f) => ({ image: files.ticket(await converter.png(f), true).url }),
    video: async (f) => ({ video: files.ticket(await converter.mp4(f), true).url }),
    archive: async (f) => ({ list: await converter.list(f) }),
    epub: async (f) => { const { dir, chapters } = await converter.epub(f); const base = files.ticketDir(dir); return { chapters: chapters.map((c) => ({ title: c.title, url: base + c.rel.split("/").map(encodeURIComponent).join("/") })) }; },
    xmind: async (f) => ({ text: await converter.xmind(f) }),
    text: async (f) => {
      const { size } = statSync(f);
      const max = FILES.maxTextKB * 1024;
      const buf = Buffer.alloc(Math.min(size, max));
      const fd = openSync(f, "r");
      try { readSync(fd, buf, 0, buf.length, 0); } finally { closeSync(fd); }
      if (buf.subarray(0, 4096).includes(0) && !(buf[0] === 0xff && buf[1] === 0xfe)) throw new Error("這不是文字檔，沒辦法預覽");
      let end = buf.length; // do not cut a character in half
      if (size > max) while (end > 0 && buf[end - 1] !== 10) end--;
      return { text: decode(buf.subarray(0, end || buf.length)).replace(/^\uFEFF/, ""), cut: size > max };
    },
  };
  const api = {
    "/api/upload": async (q, req) => ({ file: await files.save(router.room(q.get("room")).id, q.get("name") ?? "", req) }),
    "/api/open": async (q, req) => files.ticket((await body(req)).path),
    "/api/content": async (q, req) => {
      const { path, as } = await body(req);
      const { file } = files.check(path);
      const kind = files.ticket(path).kind;
      if (as === "pdf" && kind === "sheet") return VIEW.doc(file); // a printed look of a spreadsheet
      return (VIEW[as === "text" || kind === "md" || kind === "other" ? "text" : kind] ?? VIEW.text)(file);
    },
    "/api/changed": async (q) => ({ mtime: files.changed(q.get("ticket")) }),
    "/api/reveal": async (q, req) => { const { path, how } = await body(req); files.reveal(path, how); return {}; },
  };

  // ---- the owner opens a web page to read together ----
  api["/api/page"] = async (q, req) => {
    const c = await body(req);
    const room = router.room(text(c.room, "房間")).id;
    if (c.do === "open") await pages.open(room, c.url);
    else if (c.do === "show") await pages.show(room, c.no);
    else if (c.do === "remove") await pages.remove(room, c.no);
    else if (c.do === "close") await pages.close(room);
    else throw new Error("不認得的指令");
    sync();
    return {};
  };

  // ---- backstage: the fixed texts ----
  // The same functions as the real thing, with made-up values.
  const sample = (part, name = names[0]) => {
    const folder = slash(join(WORKSPACE, "tasks", "t-example"));
    const inbox = slash(join(WORKSPACE, "inbox", name, "w-example.md")), reply = slash(join(WORKSPACE, "outbox", name, "w-example.md"));
    if (part === "wake") return wakeText({ name, news: false, room: "lobby (大廳)", members: names.map(called).join(", "), handoffs: LIMITS.maxHandoffs, reply, header: header("lobby", "m-example"), messages: `<message id="m-example" from="owner" to="${name}" time="${iso(Date.now())}" ADDRESSED TO YOU>\n（你在房間裡打的話）\n</message>` });
    if (part === "rules") return prompts.rules();
    if (part === "page") return prompts.fill("page", { no: 1, others: "2. （另一頁的標題） | https://example.com/two", title: "（網頁標題）", url: "https://example.com/", where: "35%", files: "（文字檔和畫面的位置）", view: "（你螢幕上的文字）", selected: "（你選取的文字）", request: reply.replace(/\.md$/, "-page-1.json"), answer: slash(join(WORKSPACE, "pages", "lobby", "w-example-1.md")), max: PAGE.maxCollect, gap: PAGE.gapSec });
    return prompts.fill(part, { inbox, reply, rules: RULES, folder, id: "t-example", title: "（標題）", body: "（你寫的內容）", files: "",
      me: "hermes", in: "/opt/data/agents-chat/in", out: "/opt/data/agents-chat/out", ...(part === "relay" && { rules: "（群聊規則全文）", inbox: "（每次叫醒的說明）" }),
      ...(part === "look" && { files: "- 1.png", question: "（你在群裡問的話）" }), ...(part === "pictures" && { seen: "（小幫手看到的內容）" }) });
  };
  const allPrompts = () => ({ parts: prompts.list(sample) });
  api["/api/prompts"] = async () => allPrompts();
  api["/api/prompts/save"] = async (q, req) => {
    const { id, text } = await body(req);
    prompts.save(id, text);
    writeRules();
    log(`the owner ${text === null ? "restored" : "changed"} the prompt "${id}"`);
    return allPrompts();
  };

  // ---- backstage: character cards ----
  const backstage = () => ({
    common: personas.common, limit: LIMIT, templates: CARD_TEMPLATES,
    lengths: Object.entries(LENGTHS).map(([id, l]) => ({ id, label: l.label, prompt: prompts.text(`length-${id}`) })),
    members: names.map((n) => ({ name: n, label: MEMBERS[n].label, color: MEMBERS[n].color, free: Boolean(MEMBERS[n].free), ...personas.get(n), sent: sample("wake", n) })),
  });
  api["/api/personas"] = async () => backstage();
  api["/api/personas/save"] = async (q, req) => { personas.save(await body(req)); sync(); return backstage(); };

  // ---- backstage: models ----
  const member = (n) => { if (typeof n !== "string" || !Object.hasOwn(MEMBERS, n)) throw new Error("沒有這位成員"); return n; };
  api["/api/models"] = async () => ({ models: Object.fromEntries(await Promise.all(names.map(async (n) => [n, {
    set: modelOf(n), menu: Boolean(models.cli(n)?.list), keeps: models.cli(n)?.keeps !== false, now: herdr.terminals[n] ? models.now(n, await herdr.read(n).catch(() => "")) : null,
  }]))) });
  api["/api/models/list"] = async (q, req) => { const { name, again } = await body(req); return models.list(member(name), Boolean(again)); };
  // A running program keeps its model, so the terminal is closed and opened again with the new one.
  api["/api/models/set"] = async (q, req) => {
    const { name, model, keep } = await body(req);
    const n = member(name);
    if (!models.cli(n)?.list) throw new Error(NO_MENU);
    Models.check(model);
    mayReopen(n);
    const before = personas.get(n).model;
    const change = () => { personas.setModel(n, model); return () => personas.setModel(n, before); };
    if (!herdr.terminals[n]) { change(); return { restarted: false }; }
    const session = await reopen(n, keep && models.cli(n).keeps !== false, change);
    log(`${n}: the owner changed the model to ${model}${session ? `, going on with ${session}` : ""}`);
    return { restarted: true, kept: Boolean(session) };
  };
  const alone = (n) => !mixed[MEMBERS[n].of ?? n];
  function mayReopen(n) {
    if (links[n]) throw new Error("這是你自己的終端，請直接在那邊換模型或開新對話");
    if (launching.has(n) || switching.has(n)) throw new Error("它正在開，等它好了再換");
    const t = herdr.terminals[n];
    if (t && (router.busy[n] || !(silent(n) || ["idle", "done", "error"].includes(t.state)))) throw new Error("它正在忙，等它做完再換");
  }
  // change(): what is different afterwards. It gives back how to undo that, for when the terminal cannot be closed.
  async function reopen(n, keep, change) {
    switching.add(n);
    try {
      const session = keep && !unused[n] && !models.cli(n)?.named ? await idOf(n) : null;
      if (session) resume[n] = session; else delete resume[n];
      const undo = change();
      sync();
      try { await herdr.close(n); } catch (e) { undo(); throw e; }
      delete launchError[n];
      launching.set(n, "queued");
      startNext();
      return session;
    } finally { switching.delete(n); dirty = true; sync(); }
  }

  // ---- a new conversation: the agent forgets everything, the rooms keep everything ----
  api["/api/renew"] = async (q, req) => {
    const n = member((await body(req)).name);
    mayReopen(n);
    if (!herdr.terminals[n]) throw new Error("它不在場，先叫起來");
    const at = iso(Date.now());
    const no = await aside(n);
    await reopen(n, false, () => {
      const before = [blank[n], talks[n]];
      blank[n] = at;
      if (models.cli(n)?.named) talks[n] = `agents-chat-${at.replace(/\D/g, "").slice(0, 14)}`;
      return () => { [blank[n], talks[n]] = before; };
    });
    delete rulesSeen[n];
    log(`${n}: the owner gave it a new conversation`);
    tell(n, `${MEMBERS[n].label} 換了新對話，上面的內容它不記得了。要它看哪一則，就對那則按「回覆」。${howBack(no)}`);
    return {};
  };

  // ---- back to an older conversation: the opposite of "new conversation" ----
  const day = (ts) => new Date(ts).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const welcome = (n, e) => { if (e.where) notice(e.where, e.hello ?? `${MEMBERS[n].label} 接回了對話 #${e.no}，它記得 ${day(e.last)} 以前聊的。之後的訊息，下次點名時會一起給它`); };
  api["/api/sessions"] = async () => ({
    sessions: await Promise.all(described(sessions, router.rooms, (id) => store.messages(id)).map(async (e) => {
      const now = Boolean(MEMBERS[e.agent] && herdr.terminals[e.agent] && !unused[e.agent] && (await idOf(e.agent)) === e.session);
      return {
        no: e.no, agent: e.agent, of: e.of, label: MEMBERS[e.agent]?.label ?? e.agent, last: e.last, now, gone: !now && await models.gone(e.of, e.session),
        rooms: e.rooms.map(({ id, title, archived, confidential }) => ({ id, title, archived: Boolean(archived), confidential: Boolean(confidential) })), said: e.said ? firstWords(e.said.body, 90) : null,
      };
    })),
  });
  // Forgets what we know about the conversation an agent is in. Gives back how to undo that.
  function blankSheet(n) {
    const all = [resume, fresh, blank, unused, talks, lost, forks, rulesSeen];
    const before = all.map((o) => o[n]);
    for (const o of all) delete o[n];
    return () => { delete back[n]; all.forEach((o, i) => { if (before[i] === undefined) delete o[n]; else o[n] = before[i]; }); };
  }
  // Where a conversation goes: want.room (an id), want.title (a new room, want.confidential or not), or "own".
  // want.leave: out of all other rooms. enter(): only once nothing can go wrong any more, a failure must not leave an empty room behind.
  function destination(want, of, n, own = null) {
    const title = want.title == null ? null : text(want.title, "房間名稱", 60).replace(/\s+/g, " ");
    if (title && want.room) throw new Error("房間只能選一間");
    let room = title ? null : want.room ? router.room(text(want.room, "房間")) : own;
    if (room || title) router.checkMembers([of], room ? room.confidential : Boolean(want.confidential));
    if (want.leave) mayLeave(n, room?.id);
    return {
      id: room?.id,
      place: () => ({ room: room?.title ?? null, roomId: room?.id ?? null }),
      enter() {
        if (title) {
          room = router.createRoom({ id: id("r"), title, members: [n], confidential: Boolean(want.confidential), now: Date.now() });
          if (back[n]) back[n].where = room.id;
          dirty = true;
        }
        if (!room) return;
        if (room.archived) router.archive(room.id, false);
        if (!room.members.includes(n)) join_(room.id, [n]);
        if (want.leave) leave(n, room.id);
      },
    };
  }

  // ---- conversations from outside the chat: one moves in (want.go), or a copy of it comes in and the original stays as it is ----
  const bases = () => names.filter((n) => !MEMBERS[n].of && models.cli(n)?.outside);
  const ACTIVE_MS = 3 * 60000; // written to just now: somebody is working in it
  api["/api/outside"] = async () => {
    const known = new Set([...sessions.list().map((e) => e.session), ...Object.values(forks).map((f) => f.id), ...Object.values(on)]);
    const read = (of) => models.cli(of).outside.list().catch((e) => { log(`${of}: its own conversations cannot be read: ${e.message}`); return []; }); // one must not hide the others
    const infos = await herdr.owners?.().catch(() => []) ?? [];
    const inside = new Map(await Promise.all(bases().map(async (of) => [of, (await Promise.all(infos.map((i) => models.inside(of, i)))).filter(Boolean)])));
    const shown = new Set([...inside.values()].flat());
    // One that is open belongs in the list, also when it is too new or too short for it.
    const withOpen = async (of, l) => [...l, ...(await Promise.all(inside.get(of).filter((id) => !l.some((e) => e.id === id)).map((id) => models.cli(of).outside.find(id).catch(() => null)))).filter((e) => e?.cwd && e.last)];
    const all = await Promise.all(bases().map(async (of) => Promise.all((await withOpen(of, await read(of))).filter((e) => !known.has(e.id))
      .map(async (e) => ({ open: shown.has(e.id) || await models.open(of, e.id), of, id: e.id, title: e.title, folder: e.cwd, last: e.last, tokens: e.tokens ?? null, steps: e.steps ?? null, dirs: e.dirs ?? [], active: Date.now() - Date.parse(e.last) < ACTIVE_MS, lost: !existsSync(e.cwd) })))));
    return { talks: all.flat().sort((a, b) => b.last.localeCompare(a.last)) };
  };
  const isOpen = async (of, id) => await models.open(of, id) || Boolean(await herdr.find?.((i) => models.shows(of, id, i)).catch(() => null));
  const nameIt = (e) => (e.title ?? "沒有標題").replace(/[\s"]+/g, " ").slice(0, 80);
  // The conversation is open in a terminal of the owner: that very terminal takes part. Nothing is started, copied or read again.
  async function connect(want, of, e, name = null, own = null) {
    const t = await herdr.find((info) => models.shows(of, e.id, info));
    if (!t) throw new Error("這段還開在別的視窗，但不在 Herdr 的終端裡，接不上。先把那邊關掉再按「繼續」，或改用「接副本」");
    if (!canAdd(of)) throw new Error(`${MEMBERS[of].label} 已經有 ${MAX_SAME} 個，先收掉一個再接`);
    const n = name && !Object.hasOwn(MEMBERS, name) ? name : nextName(MEMBERS, of);
    const to = destination(want, of, n, own);
    const { at } = (await models.cli(of).outside.since?.(e.id)) ?? {};
    if (Object.hasOwn(MEMBERS, n)) throw new Error("剛剛有別的變動，請再按一次");
    makeTwin(of, n);
    links[n] = { ...t, id: e.id, title: nameIt(e), at, state: {} };
    on[n] = e.id;
    fresh[n] = iso(Date.now());
    herdr.link(n, t);
    await herdr.refresh?.();
    dirty = true;
    to.enter();
    const { roomId } = to.place();
    if (roomId) notice(roomId, `${MEMBERS[n].label} 接上了「${links[n].title}」的終端（${t.address}）。在這裡 @ 它，話會進那個終端${at === undefined ? "。直接在終端打的字不會出現在這裡" : "；在終端打的字和它的回答也會出現在這裡"}`);
    sync();
    log(`${n}: the owner connected the terminal ${t.address} with ${e.id}`);
    return { name: n, label: MEMBERS[n].label, linked: true, ...to.place() };
  }
  api["/api/outside/attach"] = async (q, req) => {
    const want = await body(req);
    const of = member(want.of);
    if (!bases().includes(of)) throw new Error("這位代理還不能接群聊以外的對話");
    const e = await models.cli(of).outside.find(want.id);
    if (!e?.cwd) throw new Error("找不到這段對話的存檔");
    if (!existsSync(e.cwd)) throw new Error(`它原本的資料夾不在了：${e.cwd}`);
    if (!want.room && !want.title) throw new Error("要選一個房間");
    if (want.go && Object.values(on).includes(e.id)) throw new Error("它已經在群聊裡了");
    if (want.go && await isOpen(of, e.id)) return connect(want, of, e);
    // A second session that has not said a word yet is taken before another one is opened: that costs no memory.
    const spare = family(MEMBERS, of).find((n) => MEMBERS[n].of && unused[n] && herdr.terminals[n] && !launching.has(n) && !switching.has(n) && !router.busy[n] && !router.queued(n)
      && !others(n, want.room).length // it was put into that room on purpose
      && ["idle", "done"].includes(herdr.terminals[n].state) && !Object.values(tasks).some((t) => t.to === n && t.state === "open"));
    if (!spare && !canAdd(of)) throw new Error(`${MEMBERS[of].label} 已經有 ${MAX_SAME} 個，都聊過了，或在別的房間裡。先收掉一個再接`);
    const n = spare ?? nextName(MEMBERS, of);
    const to = destination({ ...want, leave: Boolean(spare) }, of, n);
    let made;
    try { made = want.go ? e.id : await models.copy(of, e); } catch (x) { throw new Error(`${MEMBERS[of].label} 做不出副本：${x.message}`); }
    if (spare ? launching.has(n) || switching.has(n) || router.busy[n] || !unused[n] : Object.hasOwn(MEMBERS, n)) throw new Error("剛剛有別的變動，請再按一次"); // that took a moment
    if (!spare) makeTwin(of, n);
    const title = nameIt(e);
    const change = () => {
      const undo = blankSheet(n);
      const copy = made ?? randomUUID();
      if (!want.go) forks[n] = { from: e.id, id: copy, cwd: e.cwd, dirs: e.dirs ?? [], project: e.project ?? null, title };
      resume[n] = copy;
      fresh[n] = iso(Date.now());
      back[n] = { title, where: to.id, hello: `${MEMBERS[n].label} 帶著「${title}」的記憶進來了。${want.go ? "這就是原本那段，之後在這裡繼續，別的地方不要再開它" : "這是副本，原本那段不受影響，兩邊之後各聊各的"}。它在原本的資料夾工作：${[e.cwd, ...(e.dirs ?? [])].join("、")}` };
      return undo;
    };
    if (spare) await reopen(n, false, change);
    else { change(); delete launchError[n]; launching.set(n, "queued"); startNext(); dirty = true; }
    log(`${n}: the owner brought in ${want.go ? "" : "a copy of "}${e.id}`);
    to.enter();
    return { name: n, label: MEMBERS[n].label, ...to.place() };
  };
  api["/api/sessions/resume"] = async (q, req) => {
    // room: go on there instead of in its own room. title: in a new room of that name (confidential or not).
    const want = await body(req);
    const e = sessions.find(want.no);
    if (!e) throw new Error("沒有這個編號的對話");
    const { agent: n, of, session } = e;
    if (!Object.hasOwn(MEMBERS, of)) throw new Error(`設定檔裡已經沒有 ${of} 了`);
    const { enter, place, id: goal } = destination(want, of, n, e.rooms.map((r) => router.rooms[r]).find(Boolean) ?? null);
    const live = Object.hasOwn(MEMBERS, n) && herdr.terminals[n];
    const said = { name: n, label: MEMBERS[n]?.label ?? n, aside: null };
    const done = (more) => { enter(); return { ...said, ...place(), ...more }; };
    if (launching.has(n) || switching.has(n)) throw new Error("它正在開，等它好了再接");
    if (live && !unused[n] && (await idOf(n)) === session) return done({ already: true });
    if (await models.gone(of, session)) throw new Error(`對話 #${e.no} 的存檔已經不在了，接不回來。房間裡的紀錄還在`);
    if (await isOpen(of, session)) return connect(want, of, await models.cli(of).outside.find(session), n, e.rooms.map((r) => router.rooms[r]).find(Boolean) ?? null);
    if (live) {
      mayReopen(n);
      const job = Object.values(tasks).find((t) => t.to === n && t.state === "open");
      if (job) throw new Error(`它還沒交卷：「${job.title}」。等它交卷，或先按「不追蹤了」`);
      said.aside = await aside(n);
    } else if (!Object.hasOwn(MEMBERS, n)) {
      if (!canAdd(of)) throw new Error(`${MEMBERS[of].label} 已經有 ${MAX_SAME} 個，先收掉一個再接`);
      makeTwin(of, n);
      said.label = MEMBERS[n].label;
    }
    const left = sessions.leftAt(n, session);
    const change = () => {
      const undo = blankSheet(n);
      if (models.cli(n)?.named) talks[n] = session; else resume[n] = session;
      fresh[n] = iso(Date.parse(e.first) - 1);
      if (left) lost[n] = { from: left, to: iso(Date.now()) };
      back[n] = { ...e, where: goal };
      return undo;
    };
    if (live) await reopen(n, false, change);
    else { change(); delete launchError[n]; launching.set(n, "queued"); startNext(); dirty = true; }
    log(`${n}: the owner brought back conversation #${e.no} (${session})`);
    return done();
  };

  // ---- the owner answers a terminal from the page ----
  const asking = (n) => {
    if (typeof n !== "string" || !Object.hasOwn(MEMBERS, n)) throw new Error("沒有這位成員");
    const a = agentState(n);
    return a.online && (a.state === "blocked" || (a.attention && a.state !== "working"));
  };
  const answering = new Set();
  api["/api/ask"] = async (q, req) => {
    const { name } = await body(req);
    if (!asking(name)) return { asking: false };
    const screen = await herdr.read(name);
    const d = readDialog(screen);
    // Answered in the meantime: only our own look at the screen said it was asking.
    if (herdr.terminals[name]?.state !== "blocked" && models.cli(name)?.asks && !d && !models.asks(name, screen)) { delete attention[name]; sync(); return { asking: false }; }
    return { asking: true, kind: herdr.terminals[name]?.kind ?? null, ask: d?.ask ?? null, options: d?.options ?? [], seen: d?.seen ?? null,
      mark: screenMark(screen), screen: screen.split(/\r?\n/).map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(-8000) };
  };
  api["/api/answer"] = async (q, req) => {
    const { name, n, seen, key, mark } = await body(req);
    if (!asking(name)) throw new Error("它現在沒有在問問題，沒有按");
    if (answering.has(name)) throw new Error("上一個回答還在送");
    answering.add(name);
    try {
      let said;
      if (key != null) {
        if (!KEYS.includes(key)) throw new Error("不能按這個鍵");
        if (screenMark(await herdr.read(name)) !== mark) throw new Error("終端的畫面已經換了，沒有按。請看過新的內容再按");
        await herdr.keys(name, key);
        said = `按了 ${key}`;
      } else {
        const d = readDialog(await herdr.read(name));
        const label = await choose({ n, seen, read: () => herdr.read(name), press: (k) => herdr.keys(name, k) });
        const what = d.ask.split("\n").map((l) => l.trim()).filter((l) => !/^(Do you want|Would you like|Environment:)/.test(l)).join(" ").slice(0, 300);
        said = `選了「${label.slice(0, 120)}」：${what}`;
      }
      if (!models.asks(name, await herdr.read(name).catch(() => ""))) delete attention[name];
      const where = router.busy[name];
      if (where && key == null) notice(where.room, `主人在 ${name} 的詢問${said}`, where.thread);
      log(`${name}: the owner answered from the page (${key ?? `option ${n}`})`);
      setTimeout(() => herdr.refresh?.(), 500); // the next question may follow at once
      return { said };
    } finally { answering.delete(name); }
  };

  // ---- HTTP + WebSocket ----
  const hosts = () => { const p = server.address()?.port; return [`127.0.0.1:${p}`, `localhost:${p}`]; };
  const server = http.createServer((req, res) => {
    const headers = { "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin" };
    const send = (code, body, type = "text/plain; charset=utf-8") => { res.writeHead(code, { ...headers, "Content-Type": type }); res.end(body); };
    // A page on another site can point its own hostname at 127.0.0.1; the Host header gives it away.
    if (!hosts().includes(req.headers.host)) return send(403, "bad host");
    let path, query;
    try { const u = new URL(req.url, "http://x"); path = decodeURIComponent(u.pathname); query = u.searchParams; } catch { return send(400, "bad path"); }
    if (path.startsWith("/view/") && (req.method === "GET" || req.method === "HEAD")) { try { return files.serve(path, query, req, res); } catch { return send(404, "not found"); } }
    if (Object.hasOwn(api, path)) {
      // The token is only in our own page; the custom header also stops plain cross-site forms.
      if (req.headers["x-chat-token"] !== token) return send(403, "no token");
      if (req.method !== "POST") return send(405, "POST only");
      const reply = (code, v) => send(code, JSON.stringify(v), TYPES[".json"]);
      api[path](query, req).then((v) => reply(200, { ok: true, ...v }), (e) => { reply(400, { ok: false, error: e.message }); req.resume(); });
      return;
    }
    if (req.method !== "GET") return send(405, "GET only");
    if (path === "/api/bootstrap") {
      if (req.headers["sec-fetch-site"] && !["same-origin", "none"].includes(req.headers["sec-fetch-site"])) return send(403, "cross site");
      const rooms = Object.keys(router.rooms).map((r) => ({ ...roomNow(r), messages: store.messages(r).slice(-HISTORY) }));
      return send(200, JSON.stringify({ token, rooms, agents: names.map(agentState), tasks: Object.values(tasks).slice(-50), bridge: bridgeState() }), TYPES[".json"]);
    }
    const file = resolve(DIST, `.${path === "/" ? "/index.html" : path}`);
    if (!file.startsWith(DIST + sep) || !existsSync(file) || !statSync(file).isFile()) return send(404, "not found");
    send(200, readFileSync(file), TYPES[extname(file)] ?? "application/octet-stream");
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, handleProtocols: (p) => (p.has("mqtt") ? "mqtt" : false) });
  server.on("upgrade", (req, socket, head) => {
    const okOrigin = hosts().some((h) => req.headers.origin === `http://${h}`);
    if (!okOrigin || !hosts().includes(req.headers.host) || req.url !== "/mqtt") {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const stream = readAll(createWebSocketStream(ws));
      stream.on("error", () => {});
      stream.viaWeb = true;
      broker.handle(stream, req);
    });
  });
  const tcp = net.createServer((s) => { s.on("error", () => {}); broker.handle(readAll(s)); });

  const listen = (srv, port) => new Promise((ok, bad) => { srv.once("error", bad); srv.listen(port, HOST, () => { srv.off("error", bad); ok(); }); });
  await listen(server, HTTP_PORT);
  await listen(tcp, MQTT_PORT);

  herdr.stateOf = async (n) => { try { return await models.cli(n)?.outside?.state?.(links[n]?.id); } catch { return null; } }; // for a linked terminal that does not report
  herdr.onChange = () => sync();
  await herdr.start();
  // Agents that were here before a reboot come back by themselves, with our options and their old conversation.
  for (const n of names) {
    const left = herdr.revived?.[n];
    if (!left || ["working", "blocked"].includes(left.state)) continue;
    const session = unused[n] || models.cli(n)?.named ? null : (await idOf(n)) ?? sessions.latest(n)?.session ?? null;
    if (session) resume[n] = session;
    launching.set(n, "queued");
    log(`${n}: back after a reboot${session ? `, going on with ${session}` : ""}`);
  }
  // Conversations from before there was a list, as far as the rooms still tell.
  for (const n of names) {
    const t = herdr.terminals[n];
    if (!t || unused[n] || sessions.latest(n)) continue;
    const since = fresh[n] ?? iso((await herdr.info(n).catch(() => null))?.created_ms ?? t.created); // "hc ls" does not say when it was opened
    for (const r of Object.keys(router.rooms)) {
      const said = store.messages(r).findLast((m) => m.from === n);
      if (said && said.ts > since) await remember(n, r, said.ts);
    }
  }
  for (const n of saved.pending ?? []) if (Object.hasOwn(MEMBERS, n) && !herdr.terminals[n]) launching.set(n, "queued");
  if (launching.size) startNext();
  sync();
  const timer = setInterval(tick, tickMs);

  return {
    router, store, sessions, tasks, token, commands, files, converter,
    port: server.address().port, mqttPort: tcp.address().port,
    async close() {
      closed = true;
      clearInterval(timer);
      pages.chrome.stop?.();
      herdr.stop();
      dirty = true;
      for (let i = 0; dirty && i < 4; i++) sync(); // the last chance to save
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections?.();
      await Promise.all([new Promise((r) => server.close(r)), new Promise((r) => broker.close(() => tcp.close(r)))]);
    },
  };
}
