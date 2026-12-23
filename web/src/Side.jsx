// The column on the left, like Herdr's: rooms above, agents below, backstage at the bottom. Folded, only the icons stay.
import React, { useEffect, useRef, useState } from "react";
import Face, { Icon } from "./Face.jsx";
import { command } from "./bus.js";
import { renew } from "./files.js";
import { clock, stateWord, tone } from "./words.js";
import Remove from "./Remove.jsx";

// ===== can be changed =====
const TILES = ["#2f7d5b", "#b4552d", "#4a62c4", "#8a4fb0", "#a13d74", "#1f6f9f", "#7a6a1f", "#5b6b78"]; // colours of the room letters
const RENEW_WARNING = "它會忘記之前聊的，房間裡的對話還在。想換回來，到「以前的對話」。";
// ==========================

const colour = (id) => TILES[[...id].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % TILES.length];
export const Tile = ({ room }) => <i className={`tile ${room.working.length ? "busy" : ""}`} style={{ background: colour(room.id) }}>{[...room.title][0].toUpperCase()}</i>;

// What the "+" shows on the line of an agent: bring it in, take it out, open one more. The room is the one on the screen.
function Change({ a, room, elsewhere, run, fail }) {
  const inside = room?.members.includes(a.name);
  if (room?.confidential && a.free) return <small className="change" title="免費模型不能進機密房間">不能進機密房間</small>;
  return <span className="change">
    {!a.online && !a.launching && <button type="button" className="small" onClick={() => run({ do: "member.start", names: [a.name], room: room?.id })}>叫起來</button>}
    {room && a.online && !inside && <button type="button" className="small" onClick={() => run({ do: "member.start", names: [a.name], room: room.id })}>加入</button>}
    {room && a.online && !inside && elsewhere.length > 0 && <button type="button" className="quiet" title={`加入「${room.title}」，並離開${elsewhere.map((r) => `「${r.title}」`).join("")}`} disabled={Boolean(a.room)} onClick={() => run({ do: "member.move", name: a.name, room: room.id })}>搬來</button>}
    {inside && <button type="button" className="quiet" title={`讓 ${a.label} 離開「${room.title}」，它的終端不會關`} disabled={room.working.includes(a.name)} onClick={() => run({ do: "room.kick", room: room.id, name: a.name })}>移出</button>}
    {!a.of && a.more && a.online && <button type="button" className="quiet" aria-label={`多開一位 ${a.label}`} title={`再開一個 ${a.label}${room ? `，加入「${room.title}」` : ""}。記憶分開，可以同時做不同的事`} onClick={() => run({ do: "member.add", of: a.name, room: room?.id })}>多開</button>}
    {a.of && !a.launching && <Remove a={a} fail={fail} />}
  </span>;
}

// The line above the agents: drag it, or use the arrow keys; two clicks give the height back to the list itself.
const CREW = { min: 96, rooms: 204 }; // rooms: what always stays for the rooms and the buttons at the bottom
function Grip({ box, height, setHeight }) {
  const to = (h) => setHeight(Math.round(Math.max(CREW.min, Math.min(h, box.current.parentElement.clientHeight - CREW.rooms))));
  const now = () => box.current.getBoundingClientRect();
  return <div className="grip" role="separator" aria-orientation="horizontal" aria-label="調整代理區高度" aria-valuenow={height ?? undefined} aria-valuemin={CREW.min} tabIndex={0} title="上下拖曳調整高度，點兩下還原"
    onDoubleClick={() => setHeight(null)}
    onKeyDown={(e) => { const d = { ArrowUp: 24, ArrowDown: -24 }[e.key]; if (d) { e.preventDefault(); to(now().height + d); } }}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); document.body.classList.add("dragging-y"); }}
    onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) to(now().bottom - e.clientY); }}
    onLostPointerCapture={() => document.body.classList.remove("dragging-y")} />;
}

function Agent({ a, room, elsewhere, changing, onSetup, onPast, fail }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (c) => { const r = await command(c); if (!r.ok) fail(r.error); };
  const free = a.online && !a.launching && !a.room && (a.silent || (!a.attention && ["idle", "done", "error"].includes(a.state)));
  const go = async () => { setBusy(true); try { await renew(a.name); } catch (e) { fail(`${a.label} 沒有換新對話：${e.message}`); } setBusy(false); setSure(false); };
  const word = stateWord(a);
  const can = a.linked ? "中斷連線" : a.of ? "換新對話或收掉" : "換新對話"; // a second session can also be closed for good
  return (
    <li className={`${tone(a)} ${a.of ? "twin" : ""}`}>
      <div className="line">
        <button type="button" className="row" title={[`${a.label}：${word}`, a.copy && `「${a.copy}」的副本`, a.linked && `接著「${a.linked}」的終端`, a.terminal, `最近一小時叫醒 ${a.wakesLastHour} 次`, "按一下調整模型和語氣"].filter(Boolean).join("\n")} aria-label={`${a.label}，${word}，調整`} onClick={() => onSetup(a.name)}>
          <Face a={a} /><b>{a.label}</b><small>{word}{a.queued > 0 && `・排隊 ${a.queued}`}</small></button>
        {changing && <Change a={a} room={room} elsewhere={elsewhere} run={run} fail={fail} />}
        {!changing && !a.online && !a.launching && <button type="button" className="small" onClick={() => run({ do: "member.start", names: [a.name] })}>叫起來</button>}
        {a.stuck && <button type="button" className="small" title="不再等這一輪，讓下一則送出" onClick={() => run({ do: "member.release", name: a.name })}>放行</button>}
        {!changing && (a.online || a.of) && !a.stuck && !a.launching && <button type="button" className="mini" aria-label={`${a.label} ${can}`} aria-expanded={sure} disabled={a.online && !free && !a.linked} title={a.online && !free && !a.linked ? `它做完這一輪才能${can}` : a.of ? can : "換新對話：從空白開始，比較省 token"} onClick={() => setSure(!sure)}><Icon name="message-square-plus" /></button>}
      </div>
      {!changing && sure && (a.online || a.of) && <div className="sure"><p>{a.linked ? "這是你自己的終端。中斷後它離開群聊，終端照常開著。" : RENEW_WARNING}</p>{a.online && !a.linked && <button type="button" className="send" disabled={busy || !free} onClick={go}>{busy ? "正在換…" : "換新對話"}</button>}{a.of && <Remove a={a} fail={fail} />}<button type="button" className="quiet" onClick={() => { setSure(false); onPast(a.name); }}>以前的對話</button><button type="button" className="quiet" disabled={busy} onClick={() => setSure(false)}>取消</button></div>}
    </li>);
}

export default function Side({ open, setOpen, rooms, swept, current, unread, onRoom, onRename, width, onAdd, onBack, onSetup, onPast, agents, bridge, asking, onAsks, latest, crewHeight, setCrewHeight, fail }) {
  const [looking, setLooking] = useState(false); // at the rooms that were swept away
  useEffect(() => { if (!swept.length) setLooking(false); }, [swept.length]);
  const run = async (c) => { const r = await command(c); if (!r.ok) fail(r.error); };
  const paused = bridge.pausedAll;
  const people = useRef(null);
  const [changing, setChanging] = useState(false); // "+": the lines of the agents show how to bring them in
  const room = rooms.find((r) => r.id === current) ?? null;
  const rest = agents.filter((a) => !a.online && !a.launching && !(room?.confidential && a.free));
  const when = (r) => { const t = latest(r); return new Date(t).toDateString() === new Date().toDateString() ? clock(t) : new Date(t).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" }); };
  return (
    <aside className={`side ${open ? "open" : "rail"}`} aria-label="房間和代理" style={open && width ? { "--w": `${width}px` } : undefined}>
      <header><h1>agents-chat <small>v{bridge.version}</small></h1>
        <button type="button" className="mini" aria-label={open ? "收起側欄" : "打開側欄"} title={open ? "收起側欄" : "打開側欄"} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="panel-left" /></button></header>
      <section className="places" aria-label="房間清單">
        <h2><span>房間</span><button type="button" className="mini" aria-label="開房間" title="開房間" onClick={onAdd}><Icon name="plus" /></button></h2>
        <ul>
          {onAsks && asking > 0 && <li className="bad"><button type="button" className="row" aria-label={`等你回答 ${asking}`} aria-pressed={current === null} onClick={onAsks}><i className="tile ask">{asking}</i><b>等你回答</b></button></li>}
          {rooms.map((r) => <li key={r.id}><button type="button" className="row" title={`${r.title}\n點兩下改名`} aria-pressed={current === r.id} onClick={() => onRoom(r.id)} onDoubleClick={() => onRename(r.id)}>
            <Tile room={r} /><b>{r.title}</b>{unread(r) ? <i className="new" title="有新訊息" /> : <small>{when(r)}</small>}</button></li>)}
          {swept.length > 0 && <li><button type="button" className="row soft" aria-expanded={looking && open} title="清掉的房間，對話都還在，可以開回來" onClick={() => { setLooking(!(looking && open)); if (!open) setOpen(true); }}>
            <i className="tile none"><Icon name="brush-cleaning" /></i><b>清掉的房間 {swept.length}</b></button></li>}
          {looking && open && swept.map((r) => <li key={r.id} className="swept"><button type="button" className="row" title={`開回「${r.title}」`} onClick={() => onBack(r)}><b>{r.title}</b><small>{when(r)}</small></button></li>)}
        </ul>
      </section>
      <section className={`people ${open && crewHeight ? "sized" : ""}`} aria-label="代理" ref={people} style={open && crewHeight ? { "--h": `${crewHeight}px` } : undefined}>
        {open && <Grip box={people} height={crewHeight} setHeight={setCrewHeight} />}
        <h2><span>代理</span><button type="button" className="mini" aria-label="增加代理" title="增加代理：叫起來、加入房間、多開一位" aria-expanded={changing && open} onClick={() => { setChanging(!(changing && open)); if (!open) setOpen(true); }}><Icon name="plus" /></button><button type="button" className="mini past-open" title="以前的對話：接回某位代理聊過的一段" aria-label="以前的對話" onClick={() => onPast("")}><Icon name="history" /><b>以前的對話</b></button></h2>
        {changing && open && <div className="changing"><small>{room ? `調整「${room.title}」的成員` : "沒有開著的房間，只叫起來"}</small>
          {rest.length > 1 && <button type="button" className="quiet" title="一次開一位" onClick={() => run({ do: "member.start", names: rest.map((a) => a.name), room: room?.id })}>全部叫起來（{rest.length}）</button>}
          <button type="button" className="quiet" onClick={() => setChanging(false)}>完成</button></div>}
        <ul className="crew">{agents.map((a) => <Agent key={a.name} a={a} room={room} elsewhere={rooms.filter((r) => r.id !== current && r.members.includes(a.name))} changing={changing && open} onSetup={onSetup} onPast={onPast} fail={fail} />)}</ul>
      </section>
      <footer>
        <button type="button" className="row" aria-label="後台" title="後台：模型、語氣和底層提示詞" onClick={() => onSetup(null)}><Icon name="settings" /><b>後台</b></button>
        <button type="button" className={`row ${paused ? "stopped" : ""}`} aria-label={paused ? "解除全部暫停" : "全部暫停"} title={paused ? "解除全部暫停" : "全部暫停：不再叫醒任何代理"} aria-pressed={paused} onClick={() => run({ do: "pause.all", paused: !paused })}><Icon name={paused ? "play" : "pause"} /><b>{paused ? "解除暫停" : "全部暫停"}</b></button>
      </footer>
    </aside>);
}
