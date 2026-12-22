// Backstage: how each agent should sound. Saved on the bridge, used from the next wake-up on.
import React, { useEffect, useRef, useState } from "react";
import { models, personas, prompts, savePersona } from "./files.js";
import Model from "./Model.jsx";
import Prompts from "./Prompts.jsx";
import { useBus } from "./bus.js";

const ALL = "?all"; // the instructions everybody gets
const BASE = "?base"; // the fixed texts under everything
const FIELDS = ["title", "length", "card"];

export default function Backstage({ start, close, fail }) {
  const box = useRef(null);
  const { agents } = useBus();
  const [using, setUsing] = useState({}); // name -> { now, set, menu, keeps }
  const lookAgain = Object.values(agents).map((a) => `${a.name}${a.online}${a.state}${a.launching}`).join();
  useEffect(() => { const look = () => models().then(setUsing, () => {}); look(); const t = setInterval(look, 4000); return () => clearInterval(t); }, [lookAgain]);
  const [data, setData] = useState(null);
  const [who, setWho] = useState(null);
  const [drafts, setDrafts] = useState({}); // name -> what was changed and not saved yet
  const [note, setNote] = useState("");
  const [parts, setParts] = useState(null);
  const [texts, setTexts] = useState({}); // prompt id -> what was changed and not saved yet
  const baseChanged = (parts ?? []).some((p) => texts[p.id] !== undefined && texts[p.id] !== p.text);
  useEffect(() => { prompts().then(setParts, (e) => fail(e.message)); }, []);
  useEffect(() => { box.current.showModal(); personas().then((d) => { setData(d); setWho(start ?? d.members[0]?.name ?? ALL); }, (e) => { fail(e.message); close(); }); }, []);

  const saved = (n) => (n === ALL ? { common: data.common } : data.members.find((m) => m.name === n));
  const now = (n) => ({ ...saved(n), ...drafts[n] });
  const changed = (n) => Object.entries(drafts[n] ?? {}).some(([k, v]) => v !== saved(n)[k]);
  const dirty = data ? [ALL, ...data.members.map((m) => m.name)].filter(changed) : [];
  const edit = (v) => { setNote(""); setDrafts({ ...drafts, [who]: { ...drafts[who], ...v } }); };
  const undo = () => setDrafts({ ...drafts, [who]: {} });
  const save = async () => {
    const m = now(who);
    try {
      setData(await savePersona(who === ALL ? { common: m.common } : { name: who, ...Object.fromEntries(FIELDS.map((k) => [k, m[k]])) }));
      setDrafts((d) => ({ ...d, [who]: {} }));
      setNote("已儲存，下一則訊息就生效");
    } catch (e) { setNote(`沒有存：${e.message}`); }
  };
  const leave = () => { if (dirty.length || baseChanged) setNote("還有沒存的修改。先儲存或放棄修改，再關"); else close(); };
  const m = data && who && who !== BASE && now(who);

  return (
    <dialog className="backstage" ref={box} aria-label="群聊後台" onCancel={(e) => { e.preventDefault(); leave(); }}>
      <div className="stage">
        <header><h2>群聊後台</h2><small>模型、語氣和底層提示詞</small><button type="button" onClick={leave}>關閉</button></header>
        <nav className="cast" aria-label="代理">
          {data?.members.map((a) => { const v = now(a.name); return (
            <button type="button" key={a.name} aria-pressed={who === a.name} style={{ "--who": a.color }} onClick={() => { setWho(a.name); setNote(""); }}>
              <b>{a.label}</b>{changed(a.name) && " ●"}<small>{[v.title, data.lengths.find((l) => l.id === v.length)?.label].filter(Boolean).join("・")}</small><small>{using[a.name]?.now ?? using[a.name]?.set}</small></button>); })}
          {data && <button type="button" aria-pressed={who === ALL} onClick={() => { setWho(ALL); setNote(""); }}><b>全員共用</b>{changed(ALL) && " ●"}<small>每位代理都會看到</small></button>}
          {parts && <button type="button" aria-pressed={who === BASE} onClick={() => { setWho(BASE); setNote(""); }}><b>底層提示詞</b>{baseChanged && " ●"}<small>群聊規則、叫醒、派工</small></button>}
        </nav>
        {who === BASE && parts && <Prompts parts={parts} setParts={setParts} drafts={texts} setDrafts={setTexts} saved={() => personas().then(setData, () => {})} blocked={note} clear={() => setNote("")} />}
        {m && <form className="sheet" key={who} onSubmit={(e) => { e.preventDefault(); save(); }}>
          {who === ALL
            ? <label className="field"><b>共用指示</b><textarea value={m.common} maxLength={data.limit.common} placeholder="例如：叫我老闆。提到費用時一律寫台幣。" onChange={(e) => edit({ common: e.target.value })} /><small>{m.common.length} / {data.limit.common} 字</small></label>
            : <>
              {using[who] && agents[who] && <Model key={who} agent={agents[who]} using={using[who]} />}
              <fieldset className="field"><legend>回覆長度</legend><div className="pickone">{data.lengths.map((l) => <button type="button" key={l.id} aria-pressed={m.length === l.id} onClick={() => edit({ length: l.id })}>{l.label}</button>)}</div>
                <small>{data.lengths.find((l) => l.id === m.length)?.prompt}</small></fieldset>
              <label className="field"><b>稱號</b><input type="text" value={m.title} maxLength={data.limit.title} placeholder="可以不填" onChange={(e) => edit({ title: e.target.value })} /><small>會顯示在聊天室的名字旁邊</small></label>
              <div className="field"><b>角色卡</b>
                <div className="chips" aria-label="範本">{data.templates.map((t) => <button type="button" key={t.name} onClick={() => edit({ title: t.title, card: t.card })}>{t.name}</button>)}</div>
                <textarea aria-label="角色卡" value={m.card} maxLength={data.limit.card} placeholder="寫下它是誰、怎麼講話、在意什麼。也可以按上面的範本再改。" onChange={(e) => edit({ card: e.target.value })} />
                <small>{m.card.length} / {data.limit.card} 字{m.free ? "。這位用外部或免費的模型，不要寫公司或客戶資料" : ""}</small></div>
              <details><summary>看代理實際收到的內容{changed(who) ? "（儲存後更新）" : ""}</summary><pre>{m.sent}</pre></details>
            </>}
          <div className="savebar"><button className="send" disabled={!changed(who)}>儲存</button><button type="button" disabled={!changed(who)} onClick={undo}>放棄修改</button><span className="hint" role="status">{note}</span></div>
        </form>}
      </div>
    </dialog>);
}
