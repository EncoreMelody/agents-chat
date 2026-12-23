// The page's line to the bridge: one MQTT connection over WebSocket, plus one history fetch.
import { useEffect, useState } from "react";
import mqtt from "mqtt";

const state = { online: false, bridge: null, agents: {}, rooms: {}, messages: {}, tasks: [] };
const listeners = new Set();
let snap = { ...state };
let queued = false;
function changed() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; snap = { ...state }; for (const f of listeners) f(snap); }, 30);
}
const waiting = new Map();
let client = null;
let key = "";
export const token = () => key;
let n = 0;

function addMessages(room, list) {
  const old = state.messages[room] ?? [];
  const have = new Set(old.map((m) => m.msg_id));
  const fresh = list.filter((m) => !have.has(m.msg_id));
  if (fresh.length) state.messages[room] = [...old, ...fresh].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}
const bootstrap = async () => {
  const r = await fetch("/api/bootstrap");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
function load(b) {
  state.bridge = b.bridge;
  state.tasks = b.tasks;
  state.agents = Object.fromEntries(b.agents.map((a) => [a.name, a]));
  for (const { messages, ...room } of b.rooms) { state.rooms[room.id] = room; addMessages(room.id, messages); }
}
function onMessage(topic, payload) {
  if (!payload.length && /^chat\/agents\/[^/]+\/status$/.test(topic)) { // closed for good
    const { [topic.split("/")[2]]: _, ...rest } = state.agents;
    state.agents = rest;
    return changed();
  }
  let v;
  try { v = JSON.parse(payload.toString()); } catch { return; }
  const p = topic.split("/");
  if (topic === "chat/cmd/result") { waiting.get(v.cid)?.(v); waiting.delete(v.cid); return; }
  if (topic === "chat/bridge/status") state.bridge = v;
  else if (topic === "chat/tasks") state.tasks = v;
  else if (p[1] === "agents") state.agents = { ...state.agents, [p[2]]: v };
  else if (p[1] === "rooms" && p[3] === "state") state.rooms = { ...state.rooms, [p[2]]: v };
  else if (p[1] === "rooms" && p[3] === "messages") { state.messages = { ...state.messages }; addMessages(p[2], [v]); }
  else return;
  changed();
}

async function connect() {
  try {
    key = (await bootstrap()).token; // a restarted bridge has a new one
    const c = mqtt.connect(`ws://${location.host}/mqtt`, { username: "owner", password: key, reconnectPeriod: 0, connectTimeout: 5000, keepalive: 30, timerVariant: "native" });
    client = c;
    c.on("error", () => {});
    c.on("message", onMessage);
    c.on("connect", async () => {
      await c.subscribeAsync(["chat/rooms/#", "chat/agents/#", "chat/bridge/status", "chat/tasks", "chat/cmd/result"]);
      load(await bootstrap()); // after subscribing, so nothing falls in between
      state.online = true;
      changed();
    });
    c.on("close", () => {
      if (client !== c) return;
      client = null;
      state.online = false;
      for (const f of waiting.values()) f({ ok: false, error: "和橋接器斷線了，不確定有沒有送到" });
      waiting.clear();
      changed();
      setTimeout(connect, 2000);
    });
  } catch {
    state.online = false;
    changed();
    setTimeout(connect, 2000);
  }
}
connect();

export function command(c) {
  if (!client?.connected) return Promise.resolve({ ok: false, error: "和橋接器斷線了，沒有送出" });
  const cid = `p${Date.now()}-${++n}`;
  return new Promise((ok) => {
    waiting.set(cid, ok);
    client.publish("chat/cmd", JSON.stringify({ ...c, cid }));
    setTimeout(() => { if (waiting.delete(cid)) ok({ ok: false, error: "橋接器沒有回應" }); }, 10000);
  });
}
export function useBus() {
  const [s, set] = useState(snap);
  useEffect(() => { listeners.add(set); set(snap); return () => listeners.delete(set); }, []);
  return s;
}
