import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useBus, command } from "./bus.js";
import { stateWord } from "./words.js";
import { setOpener } from "./files.js";
import Room from "./Room.jsx";
import Preview from "./Preview.jsx";
import Ask from "./Ask.jsx";
import Backstage from "./Backstage.jsx";
import Side from "./Side.jsx";
import Past from "./Past.jsx";
import Face, { Icon } from "./Face.jsx";
import { fewPictures } from "./pictures.js";
import "./style.css";

function NewRoom({ agents, close, fail }) {
  const [title, setTitle] = useState("");
  const [secret, setSecret] = useState(false);
  const [pick, setPick] = useState(agents.filter((a) => a.online).map((a) => a.name));
  const names = pick.filter((n) => !(secret && agents.find((a) => a.name === n)?.free));
  const submit = async (e) => {
    e.preventDefault();
    const r = await command({ do: "room.create", title, members: names, confidential: secret });
    if (r.ok) close(r.room); else fail(r.error);
  };
  return (
    <form className="newroom" onSubmit={submit}>
      <input autoFocus value={title} maxLength={60} placeholder="房間名稱" aria-label="房間名稱" onChange={(e) => setTitle(e.target.value)} />
      <fieldset><legend>成員</legend>{agents.map((a) => (
        <label key={a.name}><input type="checkbox" disabled={secret && a.free} checked={names.includes(a.name)} onChange={(e) => setPick(e.target.checked ? [...pick, a.name] : pick.filter((n) => n !== a.name))} />
          <Face a={a} />{a.label}<small>{stateWord(a)}</small></label>))}</fieldset>
      <label><input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />機密：免費模型不能加入</label>
      <div><button disabled={!title.trim() || !names.length}>開房間</button><button type="button" className="quiet" onClick={() => close()}>取消</button></div>
    </form>);
}

// A file dropped beside a room must not replace the page.
for (const t of ["dragover", "drop"]) addEventListener(t, (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });

const NONE = [];
const ASKS = "?asks"; // the column of questions, beside the room; on a phone it is a page of its own
// The bridge was updated while this page stayed open: load the new page, unless something is half typed.
const typed = () => [...document.querySelectorAll("textarea, input:not([type]), input[type=text]")].some((e) => e.value.trim());
function useNewest(version, busy) {
  const old = Boolean(version) && version !== __PAGE_VERSION__;
  useEffect(() => {
    if (!old || busy || sessionStorage.getItem("agents-chat.tried") === version) return;
    const t = setInterval(() => { if (typed()) return; sessionStorage.setItem("agents-chat.tried", version); location.reload(); }, 1000);
    return () => clearInterval(t);
  }, [old, busy, version]);
  return old;
}
const WIDTH = "agents-chat.preview";
function Divider({ setWidth }) {
  const move = (x) => setWidth(Math.round(Math.min(Math.max(innerWidth - x, 320), innerWidth - document.querySelector(".page").offsetLeft - 330)));
  return <div className="divider" role="separator" aria-orientation="vertical" aria-label="調整預覽寬度" tabIndex={0}
    onKeyDown={(e) => { if (e.key === "ArrowLeft") move(e.currentTarget.getBoundingClientRect().left - 40); if (e.key === "ArrowRight") move(e.currentTarget.getBoundingClientRect().left + 40); }}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); document.body.classList.add("dragging"); }}
    onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.clientX); }}
    onLostPointerCapture={() => document.body.classList.remove("dragging")} />;
}

// The edge of the left column: drag it, or use the arrow keys; two clicks bring the first width back.
const SIDE = { start: 244, min: 190, max: 520 };
function Edge({ width, setWidth }) {
  const to = (x) => setWidth(Math.round(Math.max(SIDE.min, Math.min(x, SIDE.max, innerWidth - 400))));
  return <div className="edge" role="separator" aria-orientation="vertical" aria-label="調整側欄寬度" aria-valuenow={width} aria-valuemin={SIDE.min} aria-valuemax={SIDE.max} tabIndex={0} title="左右拖曳調整寬度，點兩下還原"
    onDoubleClick={() => setWidth(SIDE.start)}
    onKeyDown={(e) => { if (e.key === "ArrowLeft") to(width - 20); if (e.key === "ArrowRight") to(width + 20); }}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); document.body.classList.add("dragging"); }}
    onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) to(e.clientX); }}
    onLostPointerCapture={() => document.body.classList.remove("dragging")} />;
}

// The name of a room, being changed in its tab. Enter or a click elsewhere saves, Esc does not.
function Rename({ room, close, fail }) {
  const [title, setTitle] = useState(room.title);
  const done = useRef(false);
  const end = async (save) => {
    if (done.current) return;
    done.current = true;
    const t = title.trim();
    if (save && t && t !== room.title) { const r = await command({ do: "room.rename", room: room.id, title: t }); if (!r.ok) fail(r.error); }
    close();
  };
  return <input className="rename" autoFocus aria-label="房間的新名稱" value={title} maxLength={60} size={Math.min(24, Math.max(8, [...title].length * 2))} onFocus={(e) => e.target.select()} onChange={(e) => setTitle(e.target.value)}
    onBlur={() => end(true)} onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === "Enter") end(true); if (e.key === "Escape") end(false); }} />;
}

const remember = (key, start) => {
  const [v, set] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? start; } catch { return start; } });
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)); }, [v]);
  return [v, set];
};
function useMedia(q) {
  const [on, set] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => set(m.matches); f(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, [q]);
  return on;
}

function App() {
  const [opened, setOpened] = useState([]); // files looked at, newest last
  const [wide, setWide] = useState(false);
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH)) || Math.round(innerWidth * 0.42));
  useEffect(() => { localStorage.setItem(WIDTH, width); }, [width]);
  useEffect(() => { setOpener((w) => setOpened((l) => [...l.slice(-20), w])); }, []);
  const want = opened.at(-1);
  const s = useBus();
  const [adding, setAdding] = useState(false);
  const [backstage, setBackstage] = useState(null); // { who }: whose page it opens with
  const [past, setPast] = useState(null); // { word }: what the list of earlier conversations looks for at first
  const old = useNewest(s.bridge?.version, Boolean(backstage || past));
  const [toast, setToast] = useState(null);
  const timer = useRef();
  const fail = useCallback((t) => { setToast(t); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(null), 8000); }, []);
  const agents = useMemo(() => (s.bridge?.order ?? []).map((n) => s.agents[n]).filter(Boolean), [s.bridge, s.agents]);

  // A narrow window has no space for the open column: it lies on top there, and is folded at first.
  const narrow = useMedia("(max-width: 760px)"), phone = useMedia("(max-width: 520px)");
  const [side, setSide] = remember("agents-chat.side", true);
  const [over, setOver] = useState(false);
  const [sideWidth, setSideWidth] = remember("agents-chat.sidewidth", SIDE.start);
  const [crewHeight, setCrewHeight] = remember("agents-chat.crewheight", null); // null: as high as the agents need
  const [naming, setNaming] = useState(null); // the room whose name is being changed

  const asking = agents.filter((a) => a.online && (a.attention || a.state === "blocked"));
  const latest = (r) => s.messages[r.id]?.at(-1)?.ts ?? new Date(r.created).toISOString();
  const all = Object.values(s.rooms).sort((a, b) => a.created - b.created); // tabs do not change places by themselves
  const rooms = all.filter((r) => !r.archived);
  const swept = all.filter((r) => r.archived).sort((a, b) => (latest(a) < latest(b) ? 1 : -1));
  const [view, setView] = remember("agents-chat.room", null); // a room, or the questions on a phone
  const [beside, setBeside] = remember("agents-chat.beside", false); // all rooms at once
  const onAsks = phone && view === ASKS && asking.length > 0;
  const many = beside && !narrow;
  const current = onAsks ? null : rooms.find((r) => r.id === view)?.id ?? rooms.reduce((a, r) => (!a || latest(r) > latest(a) ? r : a), null)?.id;
  const go = (id) => { setView(id); setOver(false); if (many) document.getElementById(id)?.scrollIntoView({ inline: "nearest", block: "nearest" }); };

  // The blue dot: somebody spoke in a room that was not on the screen.
  const [seen, setSeen] = remember("agents-chat.seen", {});
  const spoken = (r) => s.messages[r.id]?.findLast((m) => m.from !== "system" && m.from !== "owner")?.ts ?? "";
  const looks = (r) => !document.hidden && (many || r.id === current);
  const [, wake] = useState(0);
  useEffect(() => { const f = () => wake((n) => n + 1); document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, []);
  useEffect(() => {
    const next = Object.fromEntries(all.map((r) => [r.id, seen[r.id] === undefined || looks(r) ? spoken(r) : seen[r.id]]));
    if (JSON.stringify(next) !== JSON.stringify(seen)) setSeen(next);
  });
  const unread = (r) => seen[r.id] !== undefined && !looks(r) && spoken(r) > seen[r.id];

  useEffect(() => { document.title = asking.length ? `（${asking.length}）等你回答 · agents-chat` : "agents-chat"; }, [asking.length]);
  const strip = useRef(null);
  useEffect(() => { strip.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ inline: "nearest", block: "nearest" }); }, [current]);

  if (!s.bridge) return <main className="boot">{s.online ? "載入中…" : "連不上橋接器。請點桌面的「啟動群聊」，或打 chatroom，這頁會自己接回來。"}</main>;
  const back = async (r) => { const x = await command({ do: "room.archive", room: r.id, archived: false }); if (x.ok) go(r.id); else fail(x.error); };
  return (
    <>
      <div className="sidebox">
        {narrow && over && <div className="shade" onClick={() => setOver(false)} />}
        <Side open={narrow ? over : side} setOpen={narrow ? setOver : setSide} rooms={rooms} swept={swept} current={current} unread={unread} latest={latest}
          onRoom={go} onRename={(id) => { go(id); setNaming(id); }} width={narrow ? null : sideWidth} onBack={back} onAdd={() => { setAdding(!adding); setOver(false); }} onSetup={(who) => { setBackstage({ who }); setOver(false); }} onPast={(word) => { setPast({ word }); setOver(false); }}
          agents={agents} bridge={s.bridge} asking={asking.length} onAsks={phone ? () => go(ASKS) : null} crewHeight={crewHeight} setCrewHeight={setCrewHeight} fail={fail} />
        {!narrow && side && <Edge width={sideWidth} setWidth={setSideWidth} />}
      </div>
      <div className="page">
        <nav className="tabs" aria-label="房間分頁">
          <div ref={strip}>{rooms.map((r) => r.id === naming ? <Rename key={r.id} room={r} close={() => setNaming(null)} fail={fail} /> : <button type="button" key={r.id} title={`${r.title}\n點兩下改名`} onDoubleClick={() => setNaming(r.id)} aria-pressed={r.id === current} onClick={() => go(r.id)}>{r.working.length > 0 && <i className="dot busy" />}<span>{r.title}</span>{unread(r) && <i className="new" title="有新訊息" />}</button>)}</div>
          <button type="button" className="mini" aria-label="開房間" title="開房間" onClick={() => setAdding(!adding)}><Icon name="plus" /></button>
          {!narrow && <button type="button" className="mini beside" aria-label="並排全部房間" title={beside ? "改回一次看一間" : "並排全部房間"} aria-pressed={beside} onClick={() => setBeside(!beside)}><Icon name="columns-3" /></button>}
        </nav>
        {old && <div className="alert">群聊已更新成 v{s.bridge.version}。<button type="button" onClick={() => location.reload()}>重新整理</button></div>}
        {!s.online && <div className="alert">和橋接器斷線，正在重連。畫面是斷線前的內容。</div>}
        {s.online && !s.bridge.herdr && <div className="alert">橋接器連不到 Herdr，現在叫不醒任何代理。</div>}
        {s.online && !s.bridge.tagged && <div className="alert">橋接器不在 Herdr 終端裡：代理會把通知當成主人打的字。請用 chatroom 重新啟動。</div>}
        {s.bridge.pausedAll && <div className="alert">全部暫停中：不會叫醒任何代理。</div>}
        {agents.filter((a) => a.launchError).map((a) => <div className="alert bad" key={a.name}>{a.label} 沒開成功：{a.launchError}</div>)}
        {adding && <NewRoom agents={agents} close={(id) => { setAdding(false); if (id) setView(id); }} fail={fail} />}
        <div className={`body ${want ? "split" : ""} ${want && wide ? "wide" : ""}`} style={{ "--preview": `${width}px` }}>
          <main className={`wall ${many ? "many" : "one"}`}>
            {asking.length > 0 && <div className="col asks" hidden={phone && !onAsks} key={ASKS}>{asking.map((a) => <Ask key={a.name} agent={a} fail={fail} />)}</div>}
            {/* rooms that are not shown stay alive, so a half-typed message is not lost */}
            {rooms.map((r) => <div className="col" id={r.id} hidden={!many && r.id !== current} key={r.id}><Room onRename={() => setNaming(r.id)} room={r} messages={s.messages[r.id] ?? NONE} agents={agents} tasks={s.tasks} fail={fail} limits={s.bridge.files} /></div>)}
            {!rooms.length && <p className="empty">沒有開著的房間。<button type="button" onClick={() => setAdding(true)}>開房間</button></p>}
          </main>
          {want && <Divider setWidth={setWidth} />}
          {want && <Preview want={want} wide={wide} setWide={setWide} fail={fail} close={() => { setOpened([]); setWide(false); }} back={opened.length > 1 ? () => setOpened((l) => l.slice(0, -1)) : null} />}
        </div>
      </div>
      {backstage && <Backstage start={backstage.who} close={() => setBackstage(null)} fail={fail} />}
      {past && <Past start={past.word} agents={agents} rooms={[...rooms, ...swept]} close={(id) => { setPast(null); if (id) go(id); }} />}
      {toast && <div className="toast" role="alert">{toast}</div>}
    </>);
}
fewPictures();
createRoot(document.getElementById("root")).render(<App />);
