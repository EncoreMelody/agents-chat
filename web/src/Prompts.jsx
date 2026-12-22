// Backstage: the fixed texts every agent gets. The original is always kept, so nothing can be lost here.
import React, { useRef, useState } from "react";
import { savePrompt } from "./files.js";

// drafts live in the backstage, so looking at another agent does not lose them
export default function Prompts({ parts, setParts, drafts, setDrafts, saved, blocked, clear }) {
  const [id, setId] = useState(parts[0].id);
  const [note, setOwn] = useState("");
  const setNote = (s) => { clear(); setOwn(s); };
  const box = useRef(null);
  const p = parts.find((x) => x.id === id);
  const text = drafts[id] ?? p.text;
  const changed = (x) => drafts[x.id] !== undefined && drafts[x.id] !== x.text;
  const edit = (v) => { setNote(""); setDrafts({ ...drafts, [id]: v }); };
  const save = async () => {
    try {
      setParts(await savePrompt(id, text === p.original ? null : text));
      setDrafts((d) => ({ ...d, [id]: undefined }));
      setNote("已儲存，下一則訊息就生效");
      saved();
    } catch (e) { setNote(`沒有存：${e.message}`); }
  };
  const put = (code) => { // at the cursor
    const a = box.current, at = a.selectionStart;
    edit(text.slice(0, at) + code + text.slice(a.selectionEnd));
    requestAnimationFrame(() => { a.focus(); a.setSelectionRange(at + code.length, at + code.length); });
  };

  return (
    <form className="sheet prompts" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="pickone" role="group" aria-label="哪一段">
        {parts.map((x) => <button type="button" key={x.id} aria-pressed={x.id === id} onClick={() => { setId(x.id); setNote(""); }}>{x.label}{changed(x) ? " ●" : x.changed ? "（改過）" : ""}</button>)}
      </div>
      <p>{p.about}</p>
      {p.unfit && <p className="alert">你存的內容{p.unfit}。目前先用原版，改好再存一次就會換回來。</p>}
      {p.outdated && !p.unfit && <p className="alert">群聊更新後，這一段的原版也改過了。現在用的還是你的內容，可以打開下面的原版比對。</p>}
      <div className="field">
        <textarea ref={box} aria-label={p.label} spellCheck={false} value={text} rows={p.oneLine ? 3 : p.codes.length ? 18 : 6} onChange={(e) => edit(e.target.value)} />
        <small>{text.length} / {p.max} 字。{p.oneLine ? "這一行只能用英文" : "可以用中文寫"}</small>
      </div>
      {p.codes.length > 0 && <div className="field"><b>會自動換成內容的代碼</b>
        <ul className="codes">{p.codes.map((c) => <li key={c.code}><button type="button" title="插到游標的位置" onClick={() => put(c.code)}>{c.code}</button> {c.means}{c.must && <small>一定要留</small>}</li>)}</ul></div>}
      {(p.changed || changed(p)) && <details><summary>看原版</summary><pre>{p.original}</pre></details>}
      {p.preview && <details><summary>看代理實際收到的內容{changed(p) ? "（儲存後更新）" : ""}</summary><pre>{p.preview}</pre></details>}
      <div className="savebar"><button className="send" disabled={!changed(p)}>儲存</button><button type="button" disabled={!changed(p)} onClick={() => edit(undefined)}>放棄修改</button>
        <button type="button" disabled={text === p.original} onClick={() => { edit(p.original); if (p.changed) setNote("按「儲存」才會換回原版"); }}>換回原版</button><span className="hint" role="status">{blocked || note}</span></div>
    </form>);
}
