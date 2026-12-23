// A small Markdown renderer that only ever makes React elements: no raw HTML, no images, no surprises.
import React, { createContext, useContext } from "react";
import { show } from "./files.js";

// Files the bridge found in this message; only those become buttons.
export const FilesHere = createContext([]);
const norm = (p) => { let s = p.trim(); try { s = decodeURIComponent(s); } catch { /* as written */ } return s.replace(/^file:\/\/\/?/i, "").replace(/^<|>$/g, "").replace(/(#L\d+(-L?\d+)?|:\d+(-\d+)?)$/, "").replaceAll("\\", "/").toLowerCase(); };
function FileLink({ path, children, other }) {
  const f = useContext(FilesHere).find((x) => x.path.toLowerCase() === norm(path));
  return f ? <button type="button" className="filelink" onClick={() => show({ path: f.path })}>{children}</button> : other;
}
const isLocalPage = (href) => { const u = new URL(href); return /^(127\.0\.0\.1|localhost)$/.test(u.hostname) && u.host !== location.host; };

function safeUrl(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } }
const Link = ({ url, label }) => {
  const href = safeUrl(url);
  if (!href) return <>{label ?? url}</>;
  return <>{label && label !== url ? `${label} ` : ""}<a href={href} target="_blank" rel="noopener noreferrer">{url}</a>{isLocalPage(href) && <button type="button" className="filelink small" onClick={() => show({ url: href })}>預覽</button>}</>;
};

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(!?\[[^\]\n]*\]\((?:<[^>\n]+>|[^)\s]+)\))|(https?:\/\/[^\s<>"'，。；、）)]+)|(@(?:[A-Za-z][A-Za-z0-9_-]*|[\u4e00-\u9fff]{1,12}(?:-\d+)?))/g;
export function Inline({ text, agents = [] }) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const [s] = m;
    const k = m.index;
    if (m[1]) { const c = <code>{s.slice(1, -1)}</code>; out.push(<FileLink key={k} path={s.slice(1, -1)} other={c}>{c}</FileLink>); }
    else if (m[2]) out.push(<strong key={k}><Inline text={s.slice(2, -2)} agents={agents} /></strong>);
    else if (m[3]) {
      const [, img, label, url] = /^(!?)\[([^\]]*)\]\(([^)]+)\)$/.exec(s);
      out.push(<FileLink key={k} path={url} other={<>{img ? "［圖片沒有載入］" : ""}<Link url={url} label={label} /></>}>{label || url}</FileLink>);
    } else if (m[4]) out.push(<Link key={k} url={s} />);
    else {
      const word = s.slice(1).toLowerCase();
      const a = agents.find((x) => x.name === word || x.label.toLowerCase() === word) ?? (/^[\u4e00-\u9fff]/.test(word) ? agents.filter((x) => word.startsWith(x.label.toLowerCase())).sort((x, y) => y.label.length - x.label.length)[0] : null);
      const mine = a && word !== a.name ? s.slice(0, a.label.length + 1) : s; // "@小幫手你好": only the name
      out.push(a ? <b key={k} className="at" style={{ "--who": a.color }}>{mine}</b> : s, s.slice(a ? mine.length : s.length));
    }
    at = m.index + s.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((s) => s.trim());
export function Markdown({ text, agents }) {
  const lines = text.split("\n");
  const out = [];
  const I = (t) => <Inline text={t} agents={agents} />;
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    const k = i;
    const fence = /^\s*(`{3,}|~{3,})/.exec(l);
    if (fence) {
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i]);
      i++;
      out.push(<pre key={k}><code>{code.join("\n")}</code></pre>);
    } else if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? "")) {
      const head = cells(l);
      const rows = [];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
      out.push(<div className="scroll" key={k}><table><thead><tr>{head.map((h, n) => <th key={n}>{I(h)}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, j) => <td key={j}>{I(c)}</td>)}</tr>)}</tbody></table></div>);
    } else if (/^#{1,6}\s/.test(l)) { out.push(<h4 key={k}>{I(l.replace(/^#+\s+/, ""))}</h4>); i++; }
    else if (/^\s*([-*]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l);
      const items = [];
      for (; i < lines.length && /^\s*([-*]|\d+[.)])\s+/.test(lines[i]); i++) items.push(lines[i].replace(/^\s*([-*]|\d+[.)])\s+/, ""));
      const T = ordered ? "ol" : "ul";
      out.push(<T key={k}>{items.map((t, n) => <li key={n}>{I(t)}</li>)}</T>);
    } else if (!l.trim()) i++;
    else {
      const p = [];
      for (; i < lines.length && lines[i].trim() && !/^\s*(`{3,}|~{3,}|#{1,6}\s|[-*]\s|\d+[.)]\s|\|)/.test(lines[i]); i++) p.push(lines[i]);
      if (!p.length) p.push(lines[i++]);
      out.push(<p key={k}>{p.map((t, n) => <React.Fragment key={n}>{n > 0 && <br />}{I(t)}</React.Fragment>)}</p>);
    }
  }
  return <>{out}</>;
}

// Splits a message into text and ```openui cards.
export function splitCards(body) {
  const parts = [];
  let at = 0;
  for (const m of body.matchAll(/(^|\n)[ \t]*```openui[^\n]*\n([\s\S]*?)(?:\n[ \t]*```|$)/g)) {
    if (body.slice(at, m.index).trim()) parts.push({ text: body.slice(at, m.index) });
    parts.push({ card: m[2].split("\n").map((l) => l.trim()).join("\n").trim() });
    at = m.index + m[0].length;
  }
  if (body.slice(at).trim()) parts.push({ text: body.slice(at) });
  return parts;
}
