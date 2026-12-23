// "以前的對話": every conversation an agent had, and the buttons that bring one back: to its room, to another one, or to a new one.
import React, { useEffect, useRef, useState } from "react";
import Face from "./Face.jsx";
import { bringBack, bringIn, outsideTalks, pastTalks } from "./files.js";
import { speaker } from "./twins.js";

// ===== can be changed =====
const INTRO = "接回後，那位代理會記得當時聊的內容，回到原本的房間繼續，也可以選別的房間。它現在那段會先收著，也能從這裡換回來。";
const INTRO_COPY = "這裡是你在群聊以外跟代理聊過的對話。「繼續」就是原本那段：還開著就直接接上它的終端，關掉了就在群聊裡開回來。「接副本」帶著同樣的記憶另開一份，原本那段不會動。";
const LINK = "直接接上它現在的終端：在房間 @ 它，話會進終端；";
const BOTH = "之後你在終端打的字和它的回答，也會出現在房間。";
const ONE_WAY = "這種代理還不能反過來同步，在終端打的字不會出現在房間。";
const MOVE = "會把原本這段搬進群聊。之後別在其他終端再開它，不然兩邊的內容會混在一起。";
const PRIVATE = "它記得那段對話的全部內容，可能在房間裡說出來，房間裡的其他代理（包括免費模型）都看得到。";
const SHOW = 60; // how many of those are listed at once
const BIG = 150000; // tokens: from here on the page says that a copy is expensive
const EMPTY = "還沒有紀錄。代理在房間裡說過話之後，就會出現在這裡。";
// ==========================

const when = (ts) => new Date(ts).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const wan = (n) => (n >= 10000 ? `${Math.round(n / 10000)} 萬 token` : `${n} token`);

const NEW = "+"; // the choice "a new room"
function Where({ e, rooms, free, busy, go, cancel }) {
  const own = e.rooms[0]?.id;
  // Its own room has the button "接回", unless it is in this conversation now: then every room it is not in.
  const list = rooms.filter((r) => (e.now ? r.archived || !r.members.includes(e.agent) : r.id !== own) && !(r.confidential && free));
  const [to, setTo] = useState(list[0]?.id ?? NEW);
  const [title, setTitle] = useState("");
  const [secret, setSecret] = useState(false);
  const inside = e.no ? rooms.filter((r) => !r.archived && r.id !== to && r.members.includes(e.agent)) : []; // it can leave those at the same time
  const [leave, setLeave] = useState(Boolean(e.now)); // in one room at a time, unless the owner wants it in more
  const from = e.rooms.find((r) => r.confidential);
  const open = to === NEW ? !secret : !list.find((r) => r.id === to)?.confidential;
  const submit = (ev) => { ev.preventDefault(); go({ ...(to === NEW ? { title, confidential: secret } : { room: to }), ...(leave && inside.length && { leave }) }); };
  return (
    <form className="where" aria-label={`${e.no ? `#${e.no}` : e.title ?? "這段"} 要接到哪裡`} onSubmit={submit}>
      <select value={to} aria-label="接到哪個房間" onChange={(ev) => setTo(ev.target.value)}>
        {list.map((r) => <option key={r.id} value={r.id}>{r.title}{r.archived ? "（已清掉，會開回來）" : ""}{r.confidential ? "（機密）" : ""}</option>)}
        <option value={NEW}>＋ 開新房間…</option></select>
      {to === NEW && <><input type="text" autoFocus value={title} maxLength={60} placeholder="新房間的名稱" aria-label="新房間的名稱" onChange={(ev) => setTitle(ev.target.value)} />
        {!free && <label><input type="checkbox" checked={secret} onChange={(ev) => setSecret(ev.target.checked)} />機密</label>}</>}
      <button className="send" disabled={busy || (to === NEW && !title.trim())}>{busy ? "正在接…" : e.now ? (leave && inside.length ? "搬過去" : "加入") : e.no ? "接到這裡" : e.go ? (e.open ? "接上終端" : "在這裡繼續") : "接副本進來"}</button>
      <button type="button" className="quiet" disabled={busy} onClick={cancel}>取消</button>
      {inside.length > 0 && <label className="wide"><input type="checkbox" checked={leave} onChange={(ev) => setLeave(ev.target.checked)} />同時離開{inside.map((r) => `「${r.title}」`).join("")}</label>}
      {!e.no && <p className="wrong">{e.go && (e.open ? LINK + (e.both ? BOTH : ONE_WAY) : MOVE)}{PRIVATE}{e.tokens > BIG && !(e.go && e.open) && `這段很長（約 ${wan(e.tokens)}），第一次回答要整段重讀，會用掉不少額度。`}</p>}
      {from && open && <p className="wrong">這段聊過機密房間「{from.title}」的內容。接到一般房間後，它可能會說出來，免費模型也看得到。</p>}
    </form>);
}

// Conversations from outside the chat, of the programs that can go on with a copy.
function Outside({ rooms, agents, close }) {
  const [all, setAll] = useState(null);
  const [word, setWord] = useState("");
  const [asking, setAsking] = useState(null); // { id, go }
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => { outsideTalks().then(setAll, (e) => { setAll([]); setNote(e.message); }); }, []);
  const go = async (e, where) => {
    setBusy(true); setNote("");
    try { close((await bringIn(e.of, e.id, asking.go, where)).roomId); } catch (x) { setNote(`沒有接進來：${x.message}`); setBusy(false); }
  };
  const w = word.trim().toLowerCase();
  const found = (all ?? []).filter((e) => !w || [e.title, e.folder, ...e.dirs, e.id, e.of, speaker(agents, e.of)?.label].some((t) => t?.toLowerCase().includes(w)));
  return <>
    <p>{INTRO_COPY}</p>
    <input type="search" value={word} placeholder="找標題、資料夾或代理" aria-label="找群聊以外的對話" onChange={(e) => setWord(e.target.value)} />
    {note && <p className="wrong" role="alert">{note}</p>}
    <ul>
      {found.slice(0, SHOW).map((e) => <li key={e.id} aria-label={e.title ?? "沒有標題"}>
        <Face a={speaker(agents, e.of) ?? { name: e.of, online: false }} />
        <div><header><b>{e.title ?? "沒有標題"}</b><small>{when(e.last)}</small></header>
          <small title={[e.folder, ...e.dirs].join("\n")}>{speaker(agents, e.of)?.label ?? e.of}・{e.folder}{e.dirs.length > 0 && ` 等 ${e.dirs.length + 1} 個資料夾`}{e.tokens ? `・約 ${wan(e.tokens)}` : e.steps ? `・${e.steps} 步` : ""}</small></div>
        {e.open ? <small className="here" title="按「繼續」會直接接上那個終端">開在別的終端</small> : e.active && <small className="here" title="剛剛還有人在用">剛用過</small>}
        {e.lost ? <small title="它原本的資料夾不在了">資料夾不在了</small>
          : [[true, "繼續…"], [false, "接副本…"]].map(([way, name]) => { const now = asking?.id === e.id && asking.go === way;
            return <button type="button" key={name} className="quiet" disabled={busy} aria-expanded={now} onClick={() => setAsking(now ? null : { id: e.id, go: way })}>{name}</button>; })}
        {asking?.id === e.id && <Where e={{ ...e, rooms: [], go: asking.go }} rooms={rooms} free={speaker(agents, e.of)?.free} busy={busy} go={(v) => go(e, v)} cancel={() => setAsking(null)} />}
      </li>)}
      {found.length > SHOW && <li className="none">還有 {found.length - SHOW} 段更早的，打字可以縮小範圍。</li>}
      {!all && <li className="none">正在找…</li>}
      {all && !found.length && <li className="none">{all.length ? `沒有符合「${word}」的對話。` : "這台電腦上沒有找到其他對話。"}</li>}
    </ul></>;
}

export default function Past({ start = "", agents, rooms, close }) {
  const box = useRef(null);
  const [all, setAll] = useState(null);
  const [word, setWord] = useState(start);
  const [busy, setBusy] = useState(null); // the number that is being brought back
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(null); // the number whose room is being chosen
  const [outside, setOutside] = useState(false);
  const load = () => pastTalks().then(setAll, (e) => { setAll([]); setNote(e.message); });
  useEffect(() => { box.current.showModal(); load(); }, []);
  const go = async (e, where) => {
    setBusy(e.no); setNote("");
    try { close((await bringBack(e.no, where)).roomId); } catch (x) { setNote(`#${e.no} 沒有接回：${x.message}`); setBusy(null); load(); }
  };
  const w = word.trim().toLowerCase();
  const found = (all ?? []).filter((e) => !w || [e.label, e.agent, `#${e.no}`, e.said, ...e.rooms.map((r) => r.title)].some((t) => t?.toLowerCase().includes(w)));
  return (
    <dialog className="past" ref={box} aria-label="以前的對話" onCancel={(e) => { e.preventDefault(); close(); }}>
      <header><h2>以前的對話</h2><button type="button" onClick={() => close()}>關閉</button></header>
      <nav aria-label="哪裡的對話"><button type="button" aria-pressed={!outside} onClick={() => setOutside(false)}>群聊裡的</button><button type="button" aria-pressed={outside} onClick={() => setOutside(true)}>群聊以外的</button></nav>
      {outside ? <Outside rooms={rooms} agents={agents} close={close} /> : <>
      <p>{INTRO}</p>
      <input type="search" value={word} placeholder="找代理、房間或說過的話" aria-label="找以前的對話" onChange={(e) => setWord(e.target.value)} />
      {note && <p className="wrong" role="alert">{note}</p>}
      <ul>
        {found.map((e) => <li key={e.no} aria-label={`對話 #${e.no}`}>
          <Face a={speaker(agents, e.agent) ?? { name: e.agent, online: false }} />
          <div><header><b>{e.label}</b><small>#{e.no}・{when(e.last)}</small></header>
            <small>{e.rooms.map((r) => r.title + (r.archived ? "（已清掉）" : "")).join("、") || "沒在房間說過話"}</small>
            {e.said && <p>{e.said}</p>}</div>
          {e.gone ? <small title="它的程式已經把存檔刪掉了">存檔不在了</small> : <>
            {e.now && <small className="here">現在就是這段</small>}
            <button type="button" className="quiet" disabled={busy !== null} aria-expanded={asking === e.no} aria-label={`把 #${e.no} 接到別的房間`} onClick={() => setAsking(asking === e.no ? null : e.no)}>別的房間…</button>
            {!e.now && <button type="button" className="send" disabled={busy !== null} aria-label={`接回 #${e.no}`} title={e.rooms[0] ? `回到「${e.rooms[0].title}」` : "它沒在房間說過話，只把它開回來"} onClick={() => go(e)}>{busy === e.no && asking !== e.no ? "正在接回…" : "接回"}</button>}</>}
          {asking === e.no && <Where e={e} rooms={rooms} free={speaker(agents, e.agent)?.free} busy={busy !== null} go={(w) => go(e, w)} cancel={() => setAsking(null)} />}
        </li>)}
        {all && !found.length && <li className="none">{all.length ? `沒有符合「${word}」的對話。` : EMPTY}</li>}
      </ul></>}
    </dialog>);
}
