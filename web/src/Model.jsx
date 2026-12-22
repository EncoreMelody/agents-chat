// Which model an agent runs on, and a menu to change it. The menu asks the agent's own program, so it is never out of date.
import React, { useMemo, useState } from "react";
import { modelList, setModel } from "./files.js";
import { stateWord } from "./words.js";

export default function Model({ agent, using }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [find, setFind] = useState("");
  const [pick, setPick] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const load = async (again) => { setBusy(true); setError(""); try { setData(await modelList(agent.name, again)); } catch (e) { setError(`查不到清單：${e.message}。可以直接輸入型號`); } setBusy(false); };
  const groups = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const g = new Map();
    for (const m of data?.list ?? []) if (words.every((w) => `${m.id} ${m.name} ${m.group}`.toLowerCase().includes(w))) g.set(m.group, [...(g.get(m.group) ?? []), m]);
    return [...g];
  }, [data, find]);
  const typed = find.trim();
  const own = /^\S+$/.test(typed) && !(data?.list ?? []).some((m) => m.id === typed);
  const change = async () => {
    setBusy(true); setError("");
    try { await setModel({ name: agent.name, model: pick, keep: keep && using.keeps }); setOpen(false); setPick(""); setFind(""); } catch (e) { setError(`沒有換：${e.message}`); }
    setBusy(false);
  };
  return (
    <div className="field" role="group" aria-label="模型"><b>模型</b>
      <div className="using"><strong>{agent.launching ? "正在重新開啟…" : agent.online ? using.now ?? "畫面上看不出來" : "不在場"}</strong>
        <small>{agent.online && !agent.launching ? `終端顯示的，${stateWord(agent)}` : ""}{using.set && `　下次啟動用：${using.set}`}</small>
        {using.menu && <button type="button" aria-expanded={open} disabled={Boolean(agent.launching)} onClick={() => { setOpen(!open); if (!data) load(); }}>換模型</button>}</div>
      {agent.launchError && <span className="warnline" role="alert">沒開成功：{agent.launchError}</span>}
      {!using.menu && <small>這位沒有模型選單，請在 config.mjs 改它的啟動指令</small>}
      {open && <div className="models">
        <div><input type="text" autoFocus value={find} aria-label="找模型" placeholder="找型號，或直接輸入完整型號" onChange={(e) => setFind(e.target.value)} /><button type="button" disabled={busy} onClick={() => load(true)}>重新查詢</button></div>
        <div className="modellist">
          {!data && busy && <h4>正在向 {agent.label} 查詢…</h4>}
          {groups.map(([g, l]) => <React.Fragment key={g}><h4>{g}・{l.length}</h4>{l.map((m) => <button type="button" key={m.id} aria-pressed={pick === m.id} onClick={() => setPick(m.id)}>{m.name}<small>{m.id !== m.name && m.id}{m.note && `　${m.note}`}</small></button>)}</React.Fragment>)}
          {own && <><h4>清單裡沒有</h4><button type="button" aria-pressed={pick === typed} onClick={() => setPick(typed)}>用「{typed}」<small>打錯的話會開不起來</small></button></>}
        </div>
        {agent.online && (using.keeps ? <label><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />接回原本的對話</label> : <small>{agent.label} 換模型會開新的對話，下次點名時會重讀房間最近的訊息</small>)}
        <div><button type="button" className="send" disabled={!pick || busy} onClick={change}>{pick ? `換成 ${pick}` : "先選一個"}</button><small>{agent.online ? "會關掉它的終端再重開，大約 10 秒" : "下次叫起來時生效"}</small></div>
        {error && <span className="warnline" role="alert">{error}</span>}
      </div>}
    </div>);
}
