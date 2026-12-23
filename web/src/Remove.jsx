// "收掉": closes a second session for good. Asks once, because its terminal closes. The conversation can be brought back, see Past.jsx.
import React, { useState } from "react";
import { command } from "./bus.js";

const WARNING = "收掉後終端會關，房間裡的對話還在。想接回它的記憶，到「以前的對話」。"; // can be changed

export default function Remove({ a, fail }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); const r = await command({ do: "member.remove", name: a.name }); setBusy(false); setSure(false); if (!r.ok) fail(`${a.label} 沒有收掉：${r.error}`); };
  // A terminal of the owner is only disconnected; nothing closes, so nothing is asked.
  if (a.linked) return <button type="button" className="quiet" aria-label={`中斷 ${a.label} 的連線`} title="離開群聊。它的終端不會關，在那邊還能繼續聊" disabled={busy} onClick={go}>中斷連線</button>;
  if (!sure) return <button type="button" className="quiet" aria-label={`收掉 ${a.label}`} title={WARNING} onClick={() => setSure(true)}>收掉</button>;
  return <><button type="button" className="danger" title={WARNING} disabled={busy} onClick={go}>{busy ? "正在收…" : "確定收掉"}</button><button type="button" className="quiet" disabled={busy} onClick={() => setSure(false)}>取消</button></>;
}
