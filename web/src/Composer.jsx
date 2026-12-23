import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { command } from "./bus.js";
import { changeMention, findMentions, nameOf, openMention } from "./mentions.js";
import { jam } from "./twins.js";
import Remove from "./Remove.jsx";
import { show, sizeWord, upload } from "./files.js";
import { stateWord } from "./words.js";
import Face from "./Face.jsx";

const rank = (a) => (a.online ? 0 : 1);
const two = (n) => String(n).padStart(2, "0");
const stamp = () => { const d = new Date(); return `${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`; };
let serial = 0;

export default function Composer({ room, agents, reply, clearReply, fail, limits, drop }) {
  const [files, setFiles] = useState([]); // { id, name, size, part, path?, error?, thumb? }
  const picker = useRef(null);
  const [text, setText] = useState("");
  const [task, setTask] = useState(false);
  const [title, setTitle] = useState("");
  const [menu, setMenu] = useState(null); // { start, word, at }
  const [plus, setPlus] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  const caret = useRef(null);

  useLayoutEffect(() => {
    const el = box.current;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
    if (caret.current != null) { el.focus(); el.setSelectionRange(caret.current, caret.current); caret.current = null; }
  }, [text]);

  const patch = (id, v) => setFiles((l) => l.map((f) => (f.id === id ? { ...f, ...v } : f)));
  const add = (list) => {
    const room4 = limits.maxPerMessage - files.length;
    if (list.length > room4) fail(`一則訊息最多 ${limits.maxPerMessage} 個檔案`);
    for (const file of list.slice(0, Math.max(0, room4))) {
      // A screenshot from the clipboard is always called image.png: give it a name that says when.
      const name = file.shot ? file.shot : file.name;
      const blob = file.shot ? file.blob : file;
      if (blob.size > limits.maxMB * 1048576) { fail(`「${name}」太大（上限 ${limits.maxMB} MB）`); continue; }
      const id = ++serial;
      setFiles((l) => [...l, { id, name, size: blob.size, part: 0, thumb: /^image\/(png|jpeg|gif|webp|bmp)$/.test(blob.type) ? URL.createObjectURL(blob) : null }]);
      upload(room.id, blob, name, (part) => patch(id, { part })).then((f) => patch(id, { path: f.path, name: f.name, part: 100 }), (e) => patch(id, { error: e.message }));
    }
  };
  useEffect(() => { drop.current = add; });
  const remove = (f) => { if (f.thumb) URL.revokeObjectURL(f.thumb); setFiles((l) => l.filter((x) => x.id !== f.id)); };
  const onPaste = (e) => {
    const got = [...e.clipboardData.files];
    const words = e.clipboardData.getData("text/plain");
    // Excel and Word put a picture beside the text: then the text is what was meant.
    if (got.length && !words.trim()) {
      e.preventDefault();
      add(got.map((f) => (/^image\.\w+$/.test(f.name) ? { shot: `貼圖-${stamp()}.${f.name.split(".").at(-1)}`, blob: f } : f)));
    } else if (words.length > limits.pasteAsFileChars) {
      e.preventDefault();
      add([{ shot: `貼上的文字-${stamp()}.txt`, blob: new Blob([words], { type: "text/plain" }) }]);
    }
  };

  const called = (n) => { const a = agents.find((x) => x.name === n); return a ? nameOf(a) : n; };
  const allowed = agents.filter((a) => !(room.confidential && a.free));
  const online = allowed.filter((a) => a.online);
  const mentions = findMentions(text, allowed);
  const targets = mentions.includes("all") ? [...new Set([...room.members, ...mentions.filter((m) => m !== "all")])] : mentions;
  const absent = targets.map((n) => agents.find((a) => a.name === n)).filter((a) => a && !a.online);
  const asleep = absent.filter((a) => !a.launching).map((a) => a.name);
  const coming = absent.filter((a) => a.launching).map((a) => a.name);
  const stuck = jam(allowed, mentions.filter((m) => m !== "all")); // someone named is busy: offer another session
  const choices = menu ? [...allowed].sort((a, b) => rank(a) - rank(b)).map((a) => ({ key: nameOf(a), a }))
    .concat({ key: "all" }).filter((c) => c.key.startsWith(menu.word) || c.a?.name.startsWith(menu.word) || c.a?.label.toLowerCase().startsWith(menu.word)) : [];

  const look = (el) => {
    const m = openMention(el.value, el.selectionStart);
    setMenu(m ? { ...m, at: 0 } : null);
  };
  const insert = (name, from, to) => {
    const before = text.slice(0, from);
    const glue = before && /[A-Za-z0-9._-]$/.test(before) ? " " : "";
    const next = `${before}${glue}@${name} ${text.slice(to).replace(/^ /, "")}`;
    caret.current = before.length + glue.length + name.length + 2;
    setText(next);
    setMenu(null);
  };
  const toggle = (name) => {
    if (mentions.includes(name)) {
      const a = agents.find((x) => x.name === name);
      setText(changeMention(text, a));
      box.current.focus();
    } else insert(called(name), text.length, text.length);
  };

  // The owner decides: nothing is ever moved to another session by itself.
  const handOver = async () => {
    let to = stuck.free && nameOf(stuck.free);
    if (!to) {
      const r = await command({ do: "member.add", of: stuck.busy.name, room: room.id });
      if (!r.ok) return fail(r.error);
      to = r.name;
    }
    setText((t) => changeMention(t, stuck.busy, to));
    box.current.focus();
  };

  const oneTarget = !mentions.includes("all") && targets.length === 1;
  const loading = files.some((f) => !f.path && !f.error);
  const sending = files.filter((f) => f.path).map((f) => f.path);
  const outside = files.length ? targets.filter((n) => agents.find((a) => a.name === n)?.free) : [];
  const ready = (text.trim() || sending.length) && !loading && !busy && (!task || (title.trim() && oneTarget));
  async function send() {
    if (!ready) return;
    setBusy(true);
    const r = await command(task
      ? { do: "task", room: room.id, to: targets[0], title, text, files: sending }
      : { do: "say", room: room.id, to: mentions, text, reply_to: reply?.msg_id, files: sending });
    setBusy(false);
    if (!r.ok) return fail(r.error);
    for (const f of files) if (f.thumb) URL.revokeObjectURL(f.thumb);
    setFiles([]); setText(""); setTitle(""); setTask(false); setMenu(null); clearReply();
  }
  function onKey(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return; // still choosing Chinese characters
    if (menu && choices.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setMenu({ ...menu, at: (menu.at + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); insert(choices[menu.at]?.key ?? choices[0].key, menu.start, box.current.selectionStart); return; }
      if (e.key === "Escape") { setMenu(null); return; }
    }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  }

  return (
    <div className="composer">
      {reply && <div className="replying"><span>回覆 {reply.from}：{reply.body.replace(/\s+/g, " ").slice(0, 40)}</span><button type="button" className="quiet" onClick={clearReply}>取消</button></div>}
      <div className="present" aria-label="在場的代理，點一下就點名">
        {online.map((a) => (
          <button type="button" key={a.name} className="pick" aria-pressed={targets.includes(a.name)} style={{ "--who": a.color }} onClick={() => toggle(a.name)}
            title={room.members.includes(a.name) ? `點名 ${a.label}` : `${a.label} 不在這個房間，點名後會自動加入`}>
            <Face a={a} />@{nameOf(a)}{!room.members.includes(a.name) && <small>＋入房</small>}
          </button>))}
        {!online.length && <span className="hint">目前沒有代理在場，按 ＋ 叫起來</span>}
        <button type="button" className="plus" aria-expanded={plus} aria-label="叫代理起來或調整成員" title="叫代理起來" onClick={() => setPlus(!plus)}>＋</button>
      </div>
      {plus && <Roster room={room} agents={agents} fail={fail} close={() => setPlus(false)} />}
      {task && <input className="title" value={title} maxLength={120} placeholder="工作標題" aria-label="工作標題" onChange={(e) => setTitle(e.target.value)} />}
      {files.length > 0 && <div className="attached">
        {files.map((f) => (
          <div key={f.id} className={`att ${f.error ? "bad" : ""}`} title={f.error ?? f.name}>
            {f.thumb && <img src={f.thumb} alt="" />}
            <button type="button" className="quiet name" disabled={!f.path} onClick={() => show({ path: f.path })}>{f.name}</button>
            <small>{f.error ?? (f.path ? sizeWord(f.size) : `上傳中 ${f.part}%`)}</small>
            <button type="button" className="quiet" aria-label={`拿掉 ${f.name}`} onClick={() => remove(f)}>✕</button>
            {!f.path && !f.error && <i style={{ width: `${f.part}%` }} />}
          </div>))}
      </div>}
      <div className="entry">
        <input ref={picker} type="file" multiple hidden onChange={(e) => { add([...e.target.files]); e.target.value = ""; box.current.focus(); }} />
        <button type="button" className="clip" aria-label="加附件" title="加附件：選檔，也可以直接拖進來或 Ctrl+V 貼上" onClick={() => picker.current.click()}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 11.5 12 19.4a5 5 0 0 1-7.1-7.1l8.4-8.4a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></button>
        {menu && choices.length > 0 && (
          <ul className="menu" role="listbox" aria-label="點名">
            {choices.map((c, i) => (
              <li key={c.key} role="option" aria-selected={i === menu.at} onMouseDown={(e) => { e.preventDefault(); insert(c.key, menu.start, box.current.selectionStart); }}>
                {c.a ? <><Face a={c.a} /><b style={{ color: c.a.color }}>@{c.key}</b><small>{stateWord(c.a)}</small></> : <><i className="face" /><b>@all</b><small>房間全員 {room.members.length} 位</small></>}
              </li>))}
          </ul>)}
        <textarea ref={box} rows={1} value={text} aria-label={`在「${room.title}」說話`} placeholder={task ? "工作內容，並 @ 一位代理" : "說點什麼，打 @ 點名"}
          onChange={(e) => { setText(e.target.value); look(e.target); }} onKeyDown={onKey} onPaste={onPaste} onClick={(e) => look(e.target)} onBlur={() => setMenu(null)} />
        <button type="button" className="send" disabled={!ready} onClick={send}>{task ? "派工" : "送出"}</button>
      </div>
      {outside.length > 0 && <p className="outside">附件內容會送到外部或免費的模型（{outside.map(called).join("、")}），公司資料請不要給它看</p>}
      {stuck && <p className="spare"><span>{stuck.busy.label} 正在忙，這則會排隊</span><button type="button" onClick={handOver}>{stuck.free ? `改給 ${stuck.free.label}（有空）` : `多開一位 ${agents.find((a) => a.name === (stuck.busy.of ?? stuck.busy.name)).label} 來做`}</button></p>}
      <div className="foot">
        <span className={targets.length ? "will" : "hint"}>
          {task && !oneTarget ? "派工要剛好 @ 一位" : targets.length ? `會叫醒 ${targets.map(called).join("、")}` : "沒有 @ 任何人，只留言、不叫醒"}
          {coming.length > 0 && <> · {coming.map(called).join("、")} 正在開，好了就送</>}
          {asleep.length > 0 && <> · {asleep.map(called).join("、")} 不在場，會排隊 <button type="button" className="quiet" onClick={async () => { const r = await command({ do: "member.start", names: asleep }); if (!r.ok) fail(r.error); }}>叫起來</button></>}
        </span>
        <label><input type="checkbox" checked={task} onChange={(e) => setTask(e.target.checked)} />派工</label>
      </div>
    </div>
  );
}

function Roster({ room, agents, fail, close }) {
  const start = async (names) => { const r = await command({ do: "member.start", room: room.id, names }); if (!r.ok) fail(r.error); };
  const more = async (of) => { const r = await command({ do: "member.add", room: room.id, of }); if (!r.ok) fail(r.error); };
  const leave = async (name) => { const r = await command({ do: "room.kick", room: room.id, name }); if (!r.ok) fail(r.error); };
  const can = agents.filter((a) => !(room.confidential && a.free));
  const rest = can.filter((a) => !a.online && !a.launching);
  return (
    <div className="roster">
      {agents.map((a) => {
        const inside = room.members.includes(a.name);
        const no = room.confidential && a.free;
        return (<div key={a.name} className="who"><Face a={a} /><b style={{ color: a.color }}>{a.label}</b>
          <small>{no ? "免費模型，不能進機密房間" : stateWord(a)}{inside ? " · 在房間" : ""}</small>
          {!no && !a.online && !a.launching && <button type="button" onClick={() => start([a.name])}>叫起來</button>}
          {!no && a.online && !inside && <button type="button" onClick={() => start([a.name])}>加入</button>}
          {inside && <button type="button" className="quiet" disabled={room.members.length < 2 || room.working.includes(a.name)} onClick={() => leave(a.name)}>移出</button>}
          {!no && !a.of && a.more && a.online && <button type="button" className="quiet" title={`再開一個 ${a.label}，加入這個房間。記憶分開，可以同時做不同的事`} onClick={() => more(a.name)}>多開一位</button>}
          {a.of && !a.launching && <Remove a={a} fail={fail} />}
        </div>);
      })}
      <div className="who end">{rest.length > 1 && <button type="button" onClick={() => start(rest.map((a) => a.name))}>全部叫起來（{rest.length} 位，一次開一位）</button>}
        <button type="button" className="quiet" onClick={close}>收起</button></div>
    </div>
  );
}
