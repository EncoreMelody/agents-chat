// chatroom sessions [word]  /  chatroom resume <number>
// The list is read from the files, so it also works while the chat is closed. Resuming is done by the bridge.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR, HTTP_PORT, MEMBERS } from "../config.mjs";
import { Models } from "../server/models.mjs";
import { Sessions } from "../server/sessions.mjs";
import { Store } from "../server/store.mjs";

const SHOW = 15;       // how many are listed
const WAIT_S = 120;    // how long to wait for the terminal: another one may be starting first
const when = (ts) => new Date(ts).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// online: names of the agents that are here now. gone(of, session): is its file no longer there?
export async function listText({ dir, word = "", online = [], gone = async () => false }) {
  const path = join(dir, "sessions.jsonl");
  const store = new Store(dir);
  const { router = {}, on = {}, unused = {} } = store.loadState();
  const sessions = new Sessions(path);
  const all = (existsSync(path) ? sessions.list() : []).map((e) => {
    const rooms = e.rooms.map((id) => router.rooms?.[id]).filter(Boolean);
    const said = rooms.flatMap((r) => store.messages(r.id).filter((m) => m.from === e.agent && sessions.at(e.agent, m.ts) === e.session)).reduce((a, m) => (a && a.ts > m.ts ? a : m), null);
    return { ...e, rooms, said, last: said && said.ts > e.last ? said.ts : e.last };
  }).sort((a, b) => b.last.localeCompare(a.last));
  if (!all.length) return "還沒有紀錄。代理在房間裡說過話之後，就會出現在這裡。";
  const w = word.toLowerCase();
  const found = all.filter((e) => !w || e.agent.includes(w) || e.rooms.some((r) => r.title.toLowerCase().includes(w)));
  if (!found.length) return `沒有符合「${word}」的對話。`;
  const lines = [];
  for (const e of found.slice(0, SHOW)) {
    const now = online.includes(e.agent) && on[e.agent] === e.session && !unused[e.agent];
    const mark = now ? "   ● 現在就是這段" : (await gone(e.of, e.session)) ? "   ✕ 對話檔已經不在，接不回" : "";
    lines.push(`#${e.no}  ${e.agent}   ${when(e.last)}${mark}`);
    lines.push(`     房間：${e.rooms.map((r) => r.title + (r.archived ? "（已清掉）" : "")).join("、") || "（沒在房間說過話）"}`);
    if (e.said) lines.push(`     最後說：${[...e.said.body.replace(/\s+/g, " ")].slice(0, 50).join("")}`);
    lines.push("");
  }
  if (found.length > SHOW) lines.push(`還有 ${found.length - SHOW} 段更早的。加上代理或房間的名字可以縮小範圍：chatroom sessions agy\n`);
  lines.push("接回去：chatroom resume <編號>");
  return lines.join("\n");
}

// Gives the text for the owner; throws when it did not work.
export async function resume({ base, dir, no, waitS = WAIT_S, stepMs = 1000 }) {
  const e = new Sessions(join(dir, "sessions.jsonl")).find(no);
  if (!e) throw new Error(`沒有 #${no} 這段對話，用 chatroom sessions 看有哪些`);
  const end = Date.now() + waitS * 1000;
  const look = async () => { const b = await (await fetch(`${base}/api/bootstrap`)).json(); return { token: b.token, a: b.agents.find((x) => x.name === e.agent) }; };
  const ready = async () => { for (;;) { const v = await look(); if (!v.a?.launching) return v; if (Date.now() > end) throw new Error(`${e.agent} 還在開，等它好了再試一次`); await sleep(stepMs); } };
  const { token } = await ready(); // after a reboot it may be on its way back by itself
  const r = await (await fetch(`${base}/api/sessions/resume`, { method: "POST", headers: { "x-chat-token": token }, body: JSON.stringify({ no }) })).json();
  if (!r.ok) throw new Error(r.error);
  const where = r.room ? `，在房間「${r.room}」` : "";
  if (r.already) return `${r.label} 現在就在這段對話裡${where}，直接 @ 它繼續聊。`;
  const { a } = await ready();
  if (!a?.online) throw new Error(a?.launchError ?? `${r.label} 沒有開起來`);
  return `接回來了：${r.label} 回到對話 #${no}${where}。到網頁 @ 它就能繼續。${r.aside ? `\n它剛才那段對話先收著，要換回去：chatroom resume ${r.aside}` : ""}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what, arg = ""] = process.argv.slice(2);
  const base = `http://127.0.0.1:${HTTP_PORT}`;
  try {
    if (what === "resume" && arg) {
      const no = Number(arg.replace(/^#/, ""));
      if (!Number.isInteger(no)) throw new Error("要給編號，例如 chatroom resume 3。編號用 chatroom sessions 看");
      console.log(await resume({ base, dir: DATA_DIR, no }));
    } else {
      const online = await fetch(`${base}/api/bootstrap`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).then((b) => b.agents.filter((a) => a.online).map((a) => a.name), () => []);
      const models = new Models({ members: MEMBERS });
      console.log(await listText({ dir: DATA_DIR, word: arg, online, gone: (of, s) => models.gone(of, s) }));
    }
  } catch (e) { console.error(`沒有成功：${e.message}`); process.exitCode = 1; }
}
