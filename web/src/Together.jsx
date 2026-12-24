// 齊閱: one web page that the owner and the agents of this room look at together. The page itself is in the
// window beside the chat; this is the line above the conversation that says which page it is, and who got it.
import React, { useState } from "react";
import { sharePage } from "./files.js";
import { PAGE_WORDS as W, clock } from "./words.js";

/** The web address in what is being dragged, or null. A picture from a web page comes with a file: that stays an attachment. */
export const dragsLink = (d) => d.types.includes("text/uri-list") && !d.types.includes("Files");
export const linkIn = (d) => d.getData("text/uri-list").split(/\r?\n/).find((l) => /^https?:/i.test(l)) ?? null;

export default function Together({ room, agents, asking, setAsking, open, busy, fail }) {
  const [url, setUrl] = useState("");
  const p = room.page;
  const run = (v) => sharePage({ room: room.id, ...v }).catch((e) => fail(e.message));
  const free = agents.filter((a) => a.free && room.members.includes(a.name));
  const given = Object.entries(p?.given ?? {}).sort((a, b) => a[1] - b[1]).map(([n, at]) => `${agents.find((a) => a.name === n)?.label ?? n} ${clock(at)}`);
  const form = asking && !busy && (
    <form className="banner together" onSubmit={(e) => { e.preventDefault(); if (url.trim()) { open(url.trim()); setUrl(""); setAsking(false); } }}>
      <input autoFocus value={url} aria-label="要一起看的網址" placeholder={W.hint} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setAsking(false)} />
      <button disabled={!url.trim()}>{W.go}</button><button type="button" className="quiet" onClick={() => setAsking(false)}>取消</button>
    </form>);
  return (
    <>
      {busy && <div className="banner together"><span>{W.opening}</span></div>}
      {p && !busy && <div className="banner together">
        <span title={`${p.title}\n${p.url}`}><b>齊閱</b> {p.title || p.url}<small>{given.length ? `已給 ${given.join("、")}` : W.nobody}</small></span>
        {free.length > 0 && <label title={W.freeWhy}><input type="checkbox" checked={p.free} onChange={(e) => run({ do: "free", free: e.target.checked })} />免費模型也能看</label>}
        <button type="button" className="quiet" title={W.showWhy} onClick={() => run({ do: "show" })}>叫出視窗</button>
        <button type="button" className="quiet" title={W.other} onClick={() => setAsking(!asking)}>換一頁</button>
        <button type="button" className="quiet" title={W.endWhy} onClick={() => run({ do: "close" })}>結束</button>
      </div>}
      {form}
    </>);
}
