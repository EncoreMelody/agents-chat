import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Renderer } from "@openuidev/react-lang";
import { library } from "./library.jsx";
import { FilesHere, Markdown, splitCards } from "./text.jsx";
import { FileCards } from "./FileCards.jsx";
import { command } from "./bus.js";
import { clock } from "./words.js";
import { fold, sumUp } from "./fold.js";
import { speaker } from "./twins.js";
import Composer from "./Composer.jsx";
import { Icon } from "./Face.jsx";
import Working from "./Working.jsx";
import Together, { dragsLink, linkIn } from "./Together.jsx";
import { sharePage } from "./files.js";
import { PAGE_WORDS } from "./words.js";

class Guard extends React.Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() { return this.state.broken ? this.props.fallback : this.props.children; }
}

function Card({ code, onSay }) {
  const [errors, setErrors] = useState([]);
  const [ask, setAsk] = useState(null);
  const raw = (why) => <div className="broken"><small>卡片寫錯，改顯示原文{why ? `：${why}` : ""}</small><pre><code>{code}</code></pre></div>;
  const bad = errors.filter((e) => e.severity !== "warning");
  return (
    <Guard fallback={raw()}>
      {bad.length > 0 && raw(bad[0].message)}
      <div hidden={bad.length > 0}>
        {/* No toolProvider: Query() and Mutation() in a card have nothing to call. */}
        <Renderer response={code} library={library} isStreaming={false} onError={setErrors}
          onAction={(e) => { if (e.humanFriendlyMessage) setAsk(String(e.humanFriendlyMessage).slice(0, 500)); }} />
      </div>
      {ask && <div className="confirm"><span>以你的名義送出：「{ask}」</span>
        <button type="button" onClick={() => { onSay(ask); setAsk(null); }}>送出</button><button type="button" className="quiet" onClick={() => setAsk(null)}>取消</button></div>}
    </Guard>);
}

const NONE = [];
const Message = React.memo(function Message({ m, agents, onReply, onSay }) {
  const parts = useMemo(() => splitCards(m.body), [m.body]);
  if (m.from === "system") return <li className="sys"><time>{clock(m.ts)}</time> {m.body}</li>;
  const who = speaker(agents, m.from);
  return (
    <li className={`msg ${m.from === "owner" ? "mine" : ""} ${m.type}`} style={{ "--who": who?.color ?? "var(--ink)" }}>
      <header><b>{m.from === "owner" ? "主人" : who?.label ?? m.from}</b>{who?.title && <span className="role">{who.title}</span>}
        {m.mentions?.length > 0 && <span className="to">→ {m.mentions.map((x) => (x === "owner" ? "主人" : x)).join("、")}</span>}
        {m.type === "request" && <span className="tag">派工</span>}{m.type === "result" && <span className="tag">交卷</span>}{m.type === "ack" && <span className="tag" title="先回一聲，做完會再回報">收到</span>}
        {m.via === "terminal" && <span className="tag" title="直接在它的終端裡說的">終端</span>}<time>{clock(m.ts)}</time><button type="button" className="quiet reply" onClick={() => onReply(m)}>回覆</button></header>
      <FilesHere.Provider value={m.files ?? NONE}>
        {parts.map((p, i) => (p.card != null ? <Card key={i} code={p.card} onSay={(t) => onSay(m, t)} /> : <Markdown key={i} text={p.text} agents={agents} />))}
      </FilesHere.Provider>
      {m.files?.length > 0 && <FileCards files={m.files} />}
    </li>);
});

function Answers({ list, agents }) {
  const nameOf = (n) => speaker(agents, n)?.label ?? n;
  return (
    <li className="sys"><details>
      <summary><time>{clock(list[0].ts)}</time> {sumUp(list, nameOf)}</summary>
      <ul>{list.map((a) => <li key={a.id}><time>{clock(a.ts)}</time> {nameOf(a.who)}「{a.choice}」：<code>{a.what}</code></li>)}</ul>
    </details></li>);
}

export default function Room({ onRename, room, messages, agents, tasks, fail, limits }) {
  const drop = useRef(null); // set by the composer
  const [over, setOver] = useState(null); // what is held over the room: "files" or "link"
  const [asking, setAsking] = useState(false); // for the address of a page to read together
  const [opening, setOpening] = useState(false);
  const read = async (url) => { setOpening(true); try { await sharePage({ do: "open", room: room.id, url }); } catch (e) { fail(e.message); } setOpening(false); };
  const [shelf, setShelf] = useState(false);
  const files = useMemo(() => {
    const seen = new Map();
    for (const m of messages) for (const f of m.files ?? []) { seen.delete(f.path.toLowerCase()); seen.set(f.path.toLowerCase(), { ...f, from: m.from, ts: m.ts }); }
    return [...seen.values()].reverse();
  }, [messages]);
  const rows = useMemo(() => fold(messages), [messages]);
  const [reply, setReply] = useState(null);
  const list = useRef(null);
  const stick = useRef(true);
  const [behind, setBehind] = useState(false);
  const working = agents.filter((a) => room.working.includes(a.name));
  const waiting = room.paused ? NONE : agents.filter((a) => !room.working.includes(a.name) && room.queued?.includes(a.name));
  const open = tasks.filter((t) => t.room === room.id && t.state === "open");

  useLayoutEffect(() => {
    if (stick.current) list.current.scrollTop = list.current.scrollHeight; else setBehind(true);
  }, [messages.length, working.length, waiting.length]);
  useEffect(() => {
    const el = list.current; // cards change height after they render
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    for (const c of el.children) ro.observe(c);
    ro.observe(el);
    return () => ro.disconnect();
  }, [messages.length]);
  const onScroll = () => { const el = list.current; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; if (stick.current) setBehind(false); };

  const run = async (c) => { const r = await command(c); if (!r.ok) fail(r.error); };
  const onSay = React.useCallback((m, text) => run({ do: "say", room: room.id, to: agents.some((a) => a.name === m.from) ? [m.from] : [], text, reply_to: m.msg_id }), [room.id, agents.length]);

  return (
    <section className={`room ${working.length ? "live" : ""} ${room.paused ? "paused" : ""}`} aria-label={room.title}
      onDragOver={(e) => { const what = dragsLink(e.dataTransfer) ? "link" : e.dataTransfer.types.includes("Files") ? "files" : null; if (what) { e.preventDefault(); if (what === "link") e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed.startsWith("link") ? "link" : "copy"; setOver(what); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }}
      onDrop={(e) => { const link = dragsLink(e.dataTransfer) && linkIn(e.dataTransfer); if (link) { e.preventDefault(); read(link); } else if (e.dataTransfer.files.length) { e.preventDefault(); drop.current?.([...e.dataTransfer.files]); } setOver(null); }}>
      {over && <div className="dropzone">{over === "link" ? PAGE_WORDS.drop : `放開就加到「${room.title}」`}</div>}
      <header className="roomhead">
        <h2>{room.title}</h2>
        <button type="button" className="quiet" aria-expanded={shelf} disabled={!files.length} onClick={() => setShelf(!shelf)}>檔案 {files.length}</button>
        <button type="button" className="quiet" aria-expanded={asking} disabled={opening} title="和代理一起看一個網頁。也可以把網址拖進來" onClick={() => setAsking(!asking)}>齊閱</button>
        <button type="button" className="quiet" title="也可以直接在分頁上點兩下" onClick={onRename}>改名</button>
        <button type="button" className="quiet" aria-pressed={room.paused} onClick={() => run({ do: "room.pause", room: room.id, paused: !room.paused })}>{room.paused ? "繼續房間" : "暫停"}</button>
        <button type="button" className="quiet broom" aria-label="清掉這個房間" disabled={working.length > 0} title={working.length ? "還有代理在做事，做完才能清" : "清掉這個房間。對話會保留，可以從左邊「清掉的房間」開回來"} onClick={() => run({ do: "room.archive", room: room.id, archived: true })}><Icon name="brush-cleaning" /></button>
        <p>{room.confidential && <span className="tag">機密</span>}{room.members.map((n) => { const a = agents.find((x) => x.name === n), label = a?.label ?? n; const busy = room.working.includes(n);
          return <span className="member" key={n} style={{ color: a?.color }} title={a?.copy ? `「${a.copy}」的副本` : a?.linked ? `接著「${a.linked}」的終端` : undefined}>{label}{<button type="button" aria-label={`把 ${label} 移出房間`} disabled={busy} title={busy ? "它正在回這個房間的訊息，做完才能移出" : `把 ${label} 移出房間。之後再 @ 它就會自動回來`} onClick={() => run({ do: "room.kick", room: room.id, name: n })}>×</button>}</span>; })}</p>
      </header>
      {shelf && files.length > 0 && <div className="shelf"><FileCards files={files} list agents={agents} /></div>}
      <Together room={room} agents={agents} asking={asking} setAsking={setAsking} open={read} busy={opening} fail={fail} />
      {room.paused && <div className="banner">已暫停：訊息照收，不會叫醒任何人</div>}
      {open.map((t) => <div className="banner task" key={t.id}><span><b>{t.to}</b> 正在做：{t.title}</span><button type="button" className="quiet" onClick={() => run({ do: "task.cancel", task: t.id })}>不追蹤了</button></div>)}
      <ol className="log" ref={list} onScroll={onScroll} tabIndex={0} aria-label="對話">
        {!messages.length && <li className="empty">還沒有人說話。在下面 @ 一位代理開始。</li>}
        {rows.map(({ m, answers }) => (answers ? <Answers key={answers[0].id} list={answers} agents={agents} /> : <Message key={m.msg_id} m={m} agents={agents} onReply={setReply} onSay={onSay} />))}
        {[...working, ...waiting].map((a) => <Working key={a.name} a={a} room={room} />)}
      </ol>
      {behind && <button type="button" className="newer" onClick={() => { stick.current = true; setBehind(false); list.current.scrollTop = list.current.scrollHeight; }}>有新訊息 ↓</button>}
      {room.waiting.map((w) => <div className="banner stop" key={w.thread}><span>這串轉手到上限了，{w.held.join("、")} 在等</span><button type="button" onClick={() => run({ do: "thread.continue", thread: w.thread })}>繼續</button></div>)}
      <Composer room={room} agents={agents} reply={reply} clearReply={() => setReply(null)} fail={fail} limits={limits} drop={drop} />
    </section>);
}
