// "以前的對話": every conversation an agent had, and the button that brings one back to its room.
import React, { useEffect, useRef, useState } from "react";
import Face from "./Face.jsx";
import { bringBack, pastTalks } from "./files.js";
import { speaker } from "./twins.js";

// ===== can be changed =====
const INTRO = "接回後，那位代理會記得當時聊的內容，回到原本的房間繼續。它現在那段會先收著，也能從這裡換回來。";
const EMPTY = "還沒有紀錄。代理在房間裡說過話之後，就會出現在這裡。";
// ==========================

const when = (ts) => new Date(ts).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export default function Past({ start = "", agents, close }) {
  const box = useRef(null);
  const [all, setAll] = useState(null);
  const [word, setWord] = useState(start);
  const [busy, setBusy] = useState(null); // the number that is being brought back
  const [note, setNote] = useState("");
  const load = () => pastTalks().then(setAll, (e) => { setAll([]); setNote(e.message); });
  useEffect(() => { box.current.showModal(); load(); }, []);
  const go = async (e) => {
    setBusy(e.no); setNote("");
    try { close((await bringBack(e.no)).roomId); } catch (x) { setNote(`#${e.no} 沒有接回：${x.message}`); setBusy(null); load(); }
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
          {e.now ? <small className="here">現在就是這段</small> : e.gone ? <small title="它的程式已經把存檔刪掉了">存檔不在了</small>
            : <button type="button" className="send" disabled={busy !== null} aria-label={`接回 #${e.no}`} onClick={() => go(e)}>{busy === e.no ? "正在接回…" : "接回"}</button>}
        </li>)}
        {all && !found.length && <li className="none">{all.length ? `沒有符合「${word}」的對話。` : EMPTY}</li>}
      </ul>
    </dialog>);
}
