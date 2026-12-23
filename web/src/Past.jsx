// "以前的對話": every conversation an agent had, and the buttons that bring one back: to its room, to another one, or to a new one.
import React, { useEffect, useRef, useState } from "react";
import Face from "./Face.jsx";
import { bringBack, pastTalks } from "./files.js";
import { speaker } from "./twins.js";

// ===== can be changed =====
const INTRO = "接回後，那位代理會記得當時聊的內容，回到原本的房間繼續，也可以選別的房間。它現在那段會先收著，也能從這裡換回來。";
const EMPTY = "還沒有紀錄。代理在房間裡說過話之後，就會出現在這裡。";
// ==========================

const when = (ts) => new Date(ts).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const NEW = "+"; // the choice "a new room"
function Where({ e, rooms, free, busy, go, cancel }) {
  const own = e.rooms[0]?.id;
  // Its own room has the button "接回", unless it is in this conversation now: then every room it is not in.
  const list = rooms.filter((r) => (e.now ? r.archived || !r.members.includes(e.agent) : r.id !== own) && !(r.confidential && free));
  const [to, setTo] = useState(list[0]?.id ?? NEW);
  const [title, setTitle] = useState("");
  const [secret, setSecret] = useState(false);
  const from = e.rooms.find((r) => r.confidential);
  const open = to === NEW ? !secret : !list.find((r) => r.id === to)?.confidential;
  const submit = (ev) => { ev.preventDefault(); go(to === NEW ? { title, confidential: secret } : { room: to }); };
  return (
    <form className="where" aria-label={`#${e.no} 要接到哪裡`} onSubmit={submit}>
      <select value={to} aria-label="接到哪個房間" onChange={(ev) => setTo(ev.target.value)}>
        {list.map((r) => <option key={r.id} value={r.id}>{r.title}{r.archived ? "（已清掉，會開回來）" : ""}{r.confidential ? "（機密）" : ""}</option>)}
        <option value={NEW}>＋ 開新房間…</option></select>
      {to === NEW && <><input type="text" autoFocus value={title} maxLength={60} placeholder="新房間的名稱" aria-label="新房間的名稱" onChange={(ev) => setTitle(ev.target.value)} />
        {!free && <label><input type="checkbox" checked={secret} onChange={(ev) => setSecret(ev.target.checked)} />機密</label>}</>}
      <button className="send" disabled={busy || (to === NEW && !title.trim())}>{busy ? "正在接…" : e.now ? "加入" : "接到這裡"}</button>
      <button type="button" className="quiet" disabled={busy} onClick={cancel}>取消</button>
      {from && open && <p className="wrong">這段聊過機密房間「{from.title}」的內容。接到一般房間後，它可能會說出來，免費模型也看得到。</p>}
    </form>);
}

export default function Past({ start = "", agents, rooms, close }) {
  const box = useRef(null);
  const [all, setAll] = useState(null);
  const [word, setWord] = useState(start);
  const [busy, setBusy] = useState(null); // the number that is being brought back
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(null); // the number whose room is being chosen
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
      </ul>
    </dialog>);
}
