// Files under a message, or the list of everything a room has seen. A click opens the preview.
import React, { useEffect, useState } from "react";
import { KIND_WORD, openFile, show, sizeWord } from "./files.js";
import { clock } from "./words.js";
import { speaker } from "./twins.js";

function Thumb({ f }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let live = true;
    openFile(f.path).then((r) => live && setUrl(r.url), () => {});
    return () => { live = false; };
  }, [f.path]);
  return url ? <img src={url} alt={f.name} loading="lazy" onError={() => setUrl(null)} /> : null;
}

export function FileCards({ files, list = false, agents = [] }) {
  return (
    <div className={list ? "files list" : "files"}>
      {files.map((f) => (
        <button type="button" key={f.path} className={`file ${f.kind === "image" && !list ? "pictured" : ""}`} title={f.path} onClick={() => show({ path: f.path })}>
          {f.kind === "image" && !list && <Thumb f={f} />}
          <span><b>{f.name}</b><small>{KIND_WORD[f.kind] ?? "檔案"} · {sizeWord(f.size)}{f.from ? ` · ${f.from === "owner" ? "主人" : speaker(agents, f.from)?.label ?? f.from} ${clock(f.ts)}` : ""}</small></span>
        </button>))}
    </div>);
}
