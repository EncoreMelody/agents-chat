// What an agent is doing with your message, with a small scene. It costs no quota: the bridge knows these
// steps anyway and no model is asked. The words are STEPS in words.js, the scene is ".scene" in style.css.
import React, { useEffect, useState } from "react";
import { Mark } from "./Face.jsx";
import { STEPS, since } from "./words.js";

// room.doing (it was woken) -> send, read, work, end.   room.queued (it was not yet) -> wait, busy, away
export function stepOf(a, room) {
  const d = room.doing?.[a.name];
  if (d) return a.state === "blocked" ? "ask" : d.step;
  return !a.online ? "away" : a.room || a.state === "working" ? "busy" : "wait";
}

export default function Working({ a, room }) {
  const step = stepOf(a, room), at = room.doing?.[a.name]?.at;
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!at) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [at]);
  return (
    <li className="typing" style={{ "--who": a.color }}>
      <i className={`scene s-${step}`} aria-hidden="true"><Mark a={a} /></i>
      <span><b>{a.label}</b> {STEPS[step]}{at && <time>{since(now - at)}</time>}</span>
    </li>);
}
