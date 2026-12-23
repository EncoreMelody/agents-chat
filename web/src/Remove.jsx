// "收掉": closes a second session for good. Asks once, because its terminal closes. The conversation can be brought back: chatroom resume.
import React, { useState } from "react";
import { command } from "./bus.js";

const WARNING = "收掉後終端會關，房間裡的對話還在。想接回它的記憶，用 chatroom sessions 找編號。"; // can be changed

export default function Remove({ a, fail }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); const r = await command({ do: "member.remove", name: a.name }); setBusy(false); setSure(false); if (!r.ok) fail(`${a.label} 沒有收掉：${r.error}`); };
  if (!sure) return <button type="button" className="quiet" aria-label={`收掉 ${a.label}`} title={WARNING} onClick={() => setSure(true)}>收掉</button>;
  return <><button type="button" className="danger" title={WARNING} disabled={busy} onClick={go}>{busy ? "正在收…" : "確定收掉"}</button><button type="button" className="quiet" disabled={busy} onClick={() => setSure(false)}>取消</button></>;
}
