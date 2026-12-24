// 齊閱: web pages that the owner and the agents of this room look at together. The pages themselves are tabs in the
// window beside the chat; this is the box above the text field that lists them, says which one is in front and who
// got it. It can be folded to one line.
import React, { useState } from "react";
import { sharePage } from "./files.js";
import { remember } from "./remember.js";
import { PAGE_WORDS as W, clock } from "./words.js";

/** The web address in what is being dragged, or null. A picture from a web page comes with a file: that stays an attachment. */
export const dragsLink = (d) => d.types.includes("text/uri-list") && !d.types.includes("Files");
export const linkIn = (d) => d.getData("text/uri-list").split(/\r?\n/).find((l) => /^https?:/i.test(l)) ?? null;

export default function Together({ room, agents, asking, setAsking, open, busy, fail }) {
  const [url, setUrl] = useState("");
  const [unfolded, setUnfolded] = remember("agents-chat.pages", true);
  const pages = room.page?.pages ?? [], p = pages.find((x) => x.no === room.page.at) ?? pages[0];
  const run = (v) => sharePage({ room: room.id, ...v }).catch((e) => fail(e.message));
  const anyFree = agents.some((a) => a.free && room.members.includes(a.name));
  const given = (x) => Object.entries(x.given).sort((a, b) => a[1] - b[1]).map(([n, at]) => `${agents.find((a) => a.name === n)?.label ?? n} ${clock(at)}`).join("、");
  const free = (x) => anyFree && <label title={W.freeWhy}><input type="checkbox" checked={x.free} onChange={(e) => run({ do: "free", no: x.no, free: e.target.checked })} />免費模型也能看</label>;
  const form = asking && !busy && (
    <form className="banner together" onSubmit={(e) => { e.preventDefault(); if (url.trim()) { open(url.trim()); setUrl(""); setAsking(false); } }}>
      <input autoFocus value={url} aria-label="要一起看的網址" placeholder={W.hint} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setAsking(false)} />
      <button disabled={!url.trim()}>{W.go}</button><button type="button" className="quiet" onClick={() => setAsking(false)}>取消</button>
    </form>);
  if (!p && !busy && !form) return null;
  return (
    <div className="pagebox">
      {p && <div className="banner together">
        <button type="button" className="quiet fold" aria-expanded={unfolded} title={unfolded ? W.fold : W.unfold} onClick={() => setUnfolded(!unfolded)}>齊閱 {pages.length} 頁</button>
        {unfolded ? <span /> : <span title={`${p.title}\n${p.url}`}>{pages.length > 1 && `${p.no}. `}{p.title || p.url}<small>{given(p) ? `已給 ${given(p)}` : W.nobody}</small></span>}
        {!unfolded && free(p)}
        <button type="button" className="quiet" title={W.showWhy} onClick={() => run({ do: "show" })}>叫出視窗</button>
        <button type="button" className="quiet" title={W.other} disabled={busy} onClick={() => setAsking(!asking)}>加一頁</button>
        <button type="button" className="quiet" title={W.endWhy} onClick={() => run({ do: "close" })}>結束</button>
      </div>}
      {p && unfolded && <ol className="pagelist" aria-label="齊閱的網頁">{pages.map((x) => <li key={x.no} aria-current={x === p || undefined}>
        <b>{x.no}</b>
        <button type="button" className="quiet" title={`${x.url}\n${W.front}`} onClick={() => run({ do: "show", no: x.no })}>{x.title || x.url}</button>
        <small>{[x === p && W.now, given(x) && `已給 ${given(x)}`].filter(Boolean).join("，")}</small>
        {free(x)}
        <button type="button" className="quiet gone" aria-label={`移除第 ${x.no} 頁`} title={W.removeWhy} onClick={() => run({ do: "remove", no: x.no })}>×</button>
      </li>)}</ol>}
      {busy && <div className="banner together"><span>{W.opening}</span></div>}
      {form}
    </div>);
}
