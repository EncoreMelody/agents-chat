// The panel beside the chat that shows a file. It follows the file: save it again and the view changes.
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { KIND_WORD, changed, content, openFile, reveal, sizeWord } from "./files.js";
const Doc = lazy(() => import("./Doc.jsx"));

const LANG = { mjs: "javascript", cjs: "javascript", js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", py: "python", ps1: "powershell", psm1: "powershell", sh: "bash", cmd: "dos", bat: "dos", yml: "yaml", htm: "html", h: "cpp", hpp: "cpp", c: "cpp", cs: "csharp", rs: "rust", rb: "ruby", kt: "kotlin", md: "markdown", svg: "xml", st: "pascal", scl: "pascal", iecst: "pascal", toml: "ini", cfg: "ini", conf: "ini" };
const LIVE = 1500; // ms between looks at the file

function Sheets({ sheets }) {
  const [at, setAt] = useState(0);
  const s = sheets[Math.min(at, sheets.length - 1)];
  const wide = Math.max(1, ...s.rows.map((r) => r.length));
  return (
    <div className="sheetbox">
      {sheets.length > 1 && <div className="sheettabs">{sheets.map((x, i) => <button type="button" key={i} aria-pressed={i === at} onClick={() => setAt(i)}>{x.name}</button>)}</div>}
      <div className="sheet"><table><tbody>{s.rows.map((r, i) => <tr key={i}><th>{i + 1}</th>{Array.from({ length: wide }, (_, j) => <td key={j} className={/^-?[\d,]+(\.\d+)?%?$/.test(r[j] ?? "") ? "num" : ""}>{r[j] ?? ""}</td>)}</tr>)}</tbody></table>
        {!s.rows.length && <p className="hint">這張表是空的</p>}</div>
      {s.total > s.rows.length && <p className="hint">只顯示前 {s.rows.length} 列，全部共 {s.total} 列</p>}
    </div>);
}

function Font({ url, name }) {
  const [ok, setOk] = useState(null);
  useEffect(() => {
    const f = new FontFace("preview-font", `url("${url}")`);
    f.load().then(() => { document.fonts.add(f); setOk(true); }, () => setOk(false));
    return () => { document.fonts.delete(f); };
  }, [url]);
  if (ok === false) return <p className="hint pad">這個字型檔打不開</p>;
  return <div className="fontbox" style={{ fontFamily: "preview-font" }}>{[48, 32, 22, 16].map((n) => <p key={n} style={{ fontSize: n }}>繁體中文 永遠的字型 ABCDEFG abcdefg 0123456789</p>)}<small>{name}</small></div>;
}

function Book({ chapters }) {
  const [at, setAt] = useState(0);
  return <div className="book"><div className="bookbar"><button type="button" disabled={!at} onClick={() => setAt(at - 1)}>上一章</button>
    <select value={at} aria-label="章節" onChange={(e) => setAt(Number(e.target.value))}>{chapters.map((c, i) => <option key={i} value={i}>{c.title}</option>)}</select>
    <button type="button" disabled={at === chapters.length - 1} onClick={() => setAt(at + 1)}>下一章</button></div>
    <iframe title={chapters[at].title} sandbox="allow-scripts" src={chapters[at].url} /></div>;
}

function Body({ file, tick, net, look }) {
  const [v, setV] = useState(null);
  const [bad, setBad] = useState(null);
  const [zoom, setZoom] = useState(false);
  const [convert, setConvert] = useState(false);
  const { kind } = file;
  const mp4 = kind === "video" && (convert || !/\.(mp4|m4v|webm|mov)$/i.test(file.name));
  const need = look === "raw" ? "text" : look === "pdf" ? "pdf" : mp4 || ["md", "text", "doc", "sheet", "parquet", "picture", "archive", "epub", "xmind", "other"].includes(kind) ? "" : null;
  useEffect(() => {
    let live = true;
    setBad(null);
    if (need === null) return undefined;
    content(file.path, need).then((r) => live && setV(r), (e) => live && setBad(e.message));
    return () => { live = false; };
  }, [file.path, tick, need, mp4]);
  const url = `${file.url}?v=${tick}`;
  if (need === null) {
    if (kind === "image") return <div className={`pic ${zoom ? "full" : ""}`} onClick={() => setZoom(!zoom)} title="點一下切換原始大小"><img src={url} alt={file.name} /></div>;
    if (kind === "video") return <div className="pic"><video key={url} src={url} controls autoPlay={false} onError={() => setConvert(true)} onLoadedMetadata={(e) => { if (!e.currentTarget.videoWidth) setConvert(true); }} /></div>;
    if (kind === "audio") return <div className="pad"><audio src={url} controls /></div>;
    if (kind === "font") return <Font url={url} name={file.name} />;
    if (kind === "pdf") return <iframe key={url} title={file.name} src={file.url} />;
    return <iframe key={`${url}${net}`} title={file.name} sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox" src={`${url}${net ? "&net=1" : ""}`} />;
  }
  if (bad) return <div className="pad"><p>{bad}</p><p className="hint">可以按上面的「用程式開啟」或「所在資料夾」。</p></div>;
  if (!v) return <p className="hint pad">{["doc", "picture"].includes(kind) || mp4 || kind === "sheet" ? "正在轉成可以看的格式，第一次會久一點…" : "載入中…"}</p>;
  if (v.pdf) return <iframe key={v.pdf} title={file.name} src={v.pdf} />;
  if (v.image) return <div className={`pic ${zoom ? "full" : ""}`} onClick={() => setZoom(!zoom)}><img src={v.image} alt={file.name} /></div>;
  if (v.video) return <div className="pic"><video src={v.video} controls /></div>;
  if (v.sheets) return <Sheets sheets={v.sheets} />;
  if (v.chapters) return <Book chapters={v.chapters} />;
  if (v.list) return <div className="sheet"><table><tbody>{v.list.items.map((x, i) => <tr key={i}><td>{x.name}</td><td className="num">{x.dir ? "資料夾" : sizeWord(x.size)}</td></tr>)}</tbody></table><p className="hint pad">共 {v.list.total} 項，解開後 {sizeWord(v.list.bytes)}{v.list.total > v.list.items.length ? `，只列出前 ${v.list.items.length} 項` : ""}</p></div>;
  if (v.text == null) return <p className="hint pad">載入中…</p>;
  const cut = v.cut && <p className="hint pad">檔案太長，只顯示前面一部分</p>;
  if ((kind === "md" || kind === "xmind") && look !== "raw") return <Suspense fallback={<p className="hint pad">載入中…</p>}><Doc text={v.text} base={file.base} folder={file.path.slice(0, file.path.lastIndexOf("/"))} toc={kind === "md"} />{cut}</Suspense>;
  const lang = LANG[file.name.split(".").at(-1).toLowerCase()] ?? file.name.split(".").at(-1).toLowerCase();
  let fence = "```"; while (v.text.includes(fence)) fence += "`";
  if (/\.(txt|log)$/i.test(file.name) || kind === "other" || v.text.length > 200000) return <><pre className="plain">{v.text}</pre>{cut}</>;
  return <Suspense fallback={<pre className="plain">{v.text}</pre>}><Doc text={`${fence}${lang}\n${v.text}\n${fence}`} toc={false} />{cut}</Suspense>;
}

export default function Preview({ want, close, wide, setWide, fail, back }) {
  const [file, setFile] = useState(null);
  const [bad, setBad] = useState(null);
  const [tick, setTick] = useState(0);
  const [net, setNet] = useState(false);
  const [look, setLook] = useState("");
  const newest = useRef(0);
  const load = useCallback(() => {
    if (want.url) { setFile({ kind: "url", name: want.url, url: want.url }); setBad(null); return; }
    openFile(want.path).then((f) => { newest.current = f.mtime; setFile(f); setBad(null); setTick((t) => t + 1); }, (e) => setBad(e.message));
  }, [want]);
  useEffect(() => { setFile(null); setNet(false); setLook(""); load(); }, [load]);
  useEffect(() => {
    if (!file?.ticket) return undefined;
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const m = await changed(file.ticket);
        if (m === null) load(); // the bridge was restarted
        else if (m > newest.current) { newest.current = m; setTick((x) => x + 1); }
      } catch { /* offline: the page already says so */ }
    }, LIVE);
    return () => clearInterval(t);
  }, [file?.ticket, load]);
  const go = (how) => reveal(file.path, how).catch((e) => fail(e.message));
  const kind = file?.kind;
  const name = file?.name ?? (want.path ?? want.url).split("/").at(-1);
  return (
    <aside className="preview" aria-label="預覽">
      <header>
        {back && <button type="button" className="quiet" onClick={back} aria-label="上一個檔案">←</button>}
        <h2 title={want.path ?? want.url}>{name}</h2>
        <small>{file ? `${KIND_WORD[kind]}${file.size != null ? ` · ${sizeWord(file.size)}` : ""}` : ""}</small>
        <button type="button" className="quiet wider" onClick={() => setWide(!wide)}>{wide ? "縮小" : "放大"}</button>
        <button type="button" className="quiet" onClick={close}>關閉</button>
        {file && <div className="tools">
          {(kind === "md" || kind === "html" || /\.svg$/i.test(file.name)) && <button type="button" aria-pressed={look === "raw"} onClick={() => setLook(look === "raw" ? "" : "raw")}>原始碼</button>}
          {kind === "sheet" && !/\.[ct]sv$/i.test(file.name) && <button type="button" aria-pressed={look === "pdf"} onClick={() => setLook(look === "pdf" ? "" : "pdf")}>列印樣式</button>}
          {kind === "html" && <button type="button" aria-pressed={net} title="網頁要從網路抓圖或程式時才開" onClick={() => setNet(!net)}>允許連網</button>}
          <button type="button" onClick={() => { load(); }}>重新整理</button>
          {(kind === "url" || kind === "html" || kind === "pdf" || kind === "image") && <a className="btn" href={kind === "html" && net ? `${file.url}?net=1` : file.url} target="_blank" rel="noopener noreferrer">新分頁</a>}
          {file.path && kind !== "html" && kind !== "text" && kind !== "other" && <button type="button" onClick={() => go("app")}>用程式開啟</button>}
          {file.path && <button type="button" onClick={() => go("folder")}>所在資料夾</button>}
        </div>}
      </header>
      <div className="stagebody">
        {bad ? <p className="pad">{bad}</p> : !file ? <p className="hint pad">載入中…</p>
          : kind === "url" ? <iframe key={tick} title={file.url} src={file.url} sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads" />
            : <Body key={file.path} file={file} tick={tick} net={net} look={look} />}
      </div>
    </aside>);
}
