// The column on the left, like Herdr's: rooms above, agents below, backstage at the bottom. Folded, only the icons stay.
import React, { useEffect, useState } from "react";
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

function Agent({ a, onSetup, onPast, fail }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (c) => { const r = await command(c); if (!r.ok) fail(r.error); };
  const free = a.online && !a.launching && !a.room && (a.silent || (!a.attention && ["idle", "done", "error"].includes(a.state)));
  const go = async () => { setBusy(true); try { await renew(a.name); } catch (e) { fail(`${a.label} 沒有換新對話：${e.message}`); } setBusy(false); setSure(false); };
  const word = stateWord(a);
  const can = a.of ? "換新對話或收掉" : "換新對話"; // a second session can also be closed for good
  return (
    <li className={`${tone(a)} ${a.of ? "twin" : ""}`}>
      <div className="line">
        <button type="button" className="row" title={[`${a.label}：${word}`, a.terminal, `最近一小時叫醒 ${a.wakesLastHour} 次`, "按一下調整模型和語氣"].filter(Boolean).join("\n")} aria-label={`${a.label}，${word}，調整`} onClick={() => onSetup(a.name)}>
          <Face a={a} /><b>{a.label}</b><small>{word}{a.queued > 0 && `・排隊 ${a.queued}`}</small></button>
        {!a.online && !a.launching && <button type="button" className="small" onClick={() => run({ do: "member.start", names: [a.name] })}>叫起來</button>}
        {a.stuck && <button type="button" className="small" title="不再等這一輪，讓下一則送出" onClick={() => run({ do: "member.release", name: a.name })}>放行</button>}
        {(a.online || a.of) && !a.stuck && !a.launching && <button type="button" className="mini" aria-label={`${a.label} ${can}`} aria-expanded={sure} disabled={a.online && !free} title={a.online && !free ? `它做完這一輪才能${can}` : a.of ? can : "換新對話：從空白開始，比較省 token"} onClick={() => setSure(!sure)}><Icon name="message-square-plus" /></button>}
      </div>
      {sure && (a.online || a.of) && <div className="sure"><p>{RENEW_WARNING}</p>{a.online && <button type="button" className="send" disabled={busy || !free} onClick={go}>{busy ? "正在換…" : "換新對話"}</button>}{a.of && <Remove a={a} fail={fail} />}<button type="button" className="quiet" onClick={() => { setSure(false); onPast(a.name); }}>以前的對話</button><button type="button" className="quiet" disabled={busy} onClick={() => setSure(false)}>取消</button></div>}
    </li>);
}

export default function Side({ open, setOpen, rooms, swept, current, unread, onRoom, onRename, width, onAdd, onBack, onSetup, onPast, agents, bridge, asking, onAsks, latest, fail }) {
  const [looking, setLooking] = useState(false); // at the rooms that were swept away
  useEffect(() => { if (!swept.length) setLooking(false); }, [swept.length]);
  const run = async (c) => { const r = await command(c); if (!r.ok) fail(r.error); };
  const paused = bridge.pausedAll;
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
      <section className="people" aria-label="代理">
        <h2><span>代理</span><button type="button" className="mini past-open" title="以前的對話：接回某位代理聊過的一段" aria-label="以前的對話" onClick={() => onPast("")}><Icon name="history" /><b>以前的對話</b></button></h2>
        <ul className="crew">{agents.map((a) => <Agent key={a.name} a={a} onSetup={onSetup} onPast={onPast} fail={fail} />)}</ul>
      </section>
      <footer>
        <button type="button" className="row" aria-label="後台" title="後台：模型、語氣和底層提示詞" onClick={() => onSetup(null)}><Icon name="settings" /><b>後台</b></button>
        <button type="button" className={`row ${paused ? "stopped" : ""}`} aria-label={paused ? "解除全部暫停" : "全部暫停"} title={paused ? "解除全部暫停" : "全部暫停：不再叫醒任何代理"} aria-pressed={paused} onClick={() => run({ do: "pause.all", paused: !paused })}><Icon name={paused ? "play" : "pause"} /><b>{paused ? "解除暫停" : "全部暫停"}</b></button>
      </footer>
    </aside>);
}
