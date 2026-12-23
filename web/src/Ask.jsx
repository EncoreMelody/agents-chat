// A question from an agent's terminal, answered here instead of in Herdr.
import React, { useCallback, useEffect, useState } from "react";
import { answer, askOf } from "./files.js";
import { gloss } from "./words.js";

const PAD = [["up", "↑"], ["down", "↓"], ["left", "←"], ["right", "→"], ["enter", "Enter"], ["esc", "Esc"], ["tab", "Tab"], ["y", "y"], ["n", "n"]];

export default function Ask({ agent, fail }) {
  const [q, setQ] = useState(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const look = useCallback(() => askOf(agent.name).then(setQ, () => {}), [agent.name]);
  useEffect(() => {
    look();
    const t = setInterval(look, 1500);
    return () => clearInterval(t);
  }, [look]);
  const send = async (v) => {
    setBusy(true);
    try { await answer({ name: agent.name, ...v }); } catch (e) { fail(e.message); }
    await look();
    setBusy(false);
  };
  if (!q?.asking) return null;
  const list = q.options.length > 0;
  return (
    <section className="ask" aria-label={`${agent.label} 在問你`} style={{ "--who": agent.color }}>
      <header><b>{agent.label}</b> {agent.silent ? "沒回報狀態" : "在等你回答"}<button type="button" className="quiet" aria-pressed={all} onClick={() => setAll(!all)}>{all ? "只看問題" : "看整個終端"}</button></header>
      {agent.silent && <span className="hint">畫面上有問題就在這裡回答。沒有的話是它沒開好，到代理名單按它右邊的「換新對話」重開，排隊的訊息會留著</span>}
      <pre>{all || !list ? q.screen : q.ask}</pre>
      {list && <div className="answers">{q.options.map((o) => {
        const zh = gloss(o.label);
        return <button type="button" key={o.n} disabled={busy} className={zh === "可以，只有這次" ? "yes" : ""} onClick={() => send({ n: o.n, seen: q.seen })}>{zh ?? o.label}{zh && <small>{o.label}</small>}</button>;
      })}</div>}
      {(all || !list) && <div className="pad9" aria-label="按鍵">{!list && <span className="hint">這個畫面沒有編號選項，請用按鍵操作：</span>}{PAD.map(([k, t]) => <button type="button" key={k} disabled={busy} onClick={() => send({ key: k, mark: q.mark })}>{t}</button>)}</div>}
    </section>);
}
