// Markdown laid out for reading. react-markdown makes React elements only: HTML inside the text is never run.
import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { show } from "./files.js";

const CALLOUT = { note: "筆記", info: "說明", tip: "提示", hint: "提示", important: "重要", success: "完成", check: "完成", done: "完成", question: "問題", help: "問題", faq: "問題", warning: "注意", caution: "注意", attention: "注意", danger: "危險", error: "錯誤", bug: "錯誤", failure: "失敗", example: "範例", quote: "引用", abstract: "摘要", summary: "摘要", todo: "待辦" };
const TONE = { success: "good", check: "good", done: "good", tip: "good", hint: "good", warning: "warn", caution: "warn", attention: "warn", question: "warn", help: "warn", faq: "warn", danger: "bad", error: "bad", bug: "bad", failure: "bad" };

// Walks the parsed text once: <br>, ==mark==, [[links]], ![[pictures]], and "> [!note]" boxes of Obsidian.
function remarkExtras() {
  const inline = (value) => {
    const out = [];
    let at = 0;
    for (const m of value.matchAll(/==([^=\n]+)==|(!?)\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g)) {
      if (m.index > at) out.push({ type: "text", value: value.slice(at, m.index) });
      if (m[1]) out.push({ type: "emphasis", data: { hName: "mark" }, children: [{ type: "text", value: m[1] }] });
      else {
        const target = m[3].split("#")[0].trim();
        const url = target.split("/").map(encodeURIComponent).join("/");
        if (m[2]) out.push({ type: "image", url, alt: target });
        else out.push({ type: "link", url: /\.[a-z0-9]{1,5}$/i.test(target) ? url : `${url}.md`, children: [{ type: "text", value: m[4] || m[3] }] });
      }
      at = m.index + m[0].length;
    }
    if (!at) return null;
    if (at < value.length) out.push({ type: "text", value: value.slice(at) });
    return out;
  };
  const walk = (node) => {
    if (!node.children) return;
    if (node.type === "blockquote") {
      const first = node.children[0]?.children?.[0];
      const m = first?.type === "text" && /^\[!(\w+)\][+-]?[ \t]*([^\n]*)\n?/.exec(first.value);
      if (m) {
        const k = m[1].toLowerCase();
        first.value = first.value.slice(m[0].length);
        node.data = { hName: "aside", hProperties: { className: ["callout", TONE[k] ?? "info"] } };
        node.children.unshift({ type: "paragraph", data: { hProperties: { className: ["callout-title"] } }, children: [{ type: "text", value: m[2] || CALLOUT[k] || m[1] }] });
      }
    }
    node.children = node.children.flatMap((c) => {
      if (c.type === "html" && /^<br\s*\/?>$/i.test(c.value.trim())) return [{ type: "break" }];
      if (c.type === "text") return inline(c.value) ?? [c];
      if (c.type !== "link") walk(c);
      return [c];
    });
  };
  return walk;
}

let mermaid = null;
let drawn = 0;
function Diagram({ code }) {
  const [svg, setSvg] = useState(null);
  const [bad, setBad] = useState(null);
  useEffect(() => {
    let live = true;
    (async () => {
      mermaid ??= (await import("mermaid")).default;
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "neutral", fontFamily: "inherit" });
      const r = await mermaid.render(`mermaid-${++drawn}`, code);
      if (live) { setSvg(URL.createObjectURL(new Blob([r.svg], { type: "image/svg+xml" }))); setBad(null); }
    })().catch((e) => live && setBad(e.message.split("\n")[0]));
    return () => { live = false; };
  }, [code]);
  if (bad) return <div className="broken"><small>流程圖寫錯，改顯示原文：{bad}</small><pre><code>{code}</code></pre></div>;
  return svg ? <img className="diagram" src={svg} alt="流程圖" /> : <p className="hint">正在畫圖…</p>;
}

const plain = (n) => (n.type === "text" ? n.value : (n.children ?? []).map(plain).join(""));

export default function Doc({ text, base = null, folder = null, toc = true }) {
  const box = useRef(null);
  const [heads, setHeads] = useState([]);
  const { props, body } = useMemo(() => {
    const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
    if (!m) return { props: [], body: text };
    const rows = m[1].split(/\r?\n/).map((l) => /^([^\s:#][^:]*):\s*(.*)$/.exec(l)).filter(Boolean).map((r) => [r[1], r[2].replace(/^(["'])(.*)\1$/, "$2")]).filter((r) => r[1]);
    return { props: rows, body: text.slice(m[0].length) };
  }, [text]);

  const components = useMemo(() => {
    const local = (u) => { try { return decodeURIComponent(u).replace(/^\.\//, ""); } catch { return u; } };
    return {
      a({ href = "", children }) {
        if (/^https?:/i.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
        if (href.startsWith("#")) return <a href={href} onClick={(e) => { e.preventDefault(); box.current.querySelector(`[id="${CSS.escape(local(href.slice(1)))}"]`)?.scrollIntoView(); }}>{children}</a>;
        const p = local(href).replace(/^file:\/\/\/?/i, "").replace(/#.*$/, "");
        const path = /^[A-Za-z]:[\\/]/.test(p) ? p : folder ? `${folder}/${p}` : null;
        return path ? <button type="button" className="filelink" onClick={() => show({ path })}>{children}</button> : <>{children}</>;
      },
      img({ src = "", alt }) {
        if (/^(https?:)?\/\//i.test(src)) return <a href={src} target="_blank" rel="noopener noreferrer">［外部圖片：{alt || src}］</a>;
        if (/^data:image\//i.test(src)) return <img src={src} alt={alt} />;
        if (!base || /^[A-Za-z]:|\.\.\//.test(local(src))) return <span className="hint">［圖片：{alt || local(src)}］</span>;
        return <img src={base + local(src).replaceAll("\\", "/").split("/").map(encodeURIComponent).join("/")} alt={alt ?? ""} onClick={() => folder && show({ path: `${folder}/${local(src)}` })} />;
      },
      table: ({ children }) => <div className="scroll"><table>{children}</table></div>,
      pre({ node, children }) {
        const code = node.children[0];
        const lang = (code?.properties?.className ?? []).map(String).find((c) => c.startsWith("language-"))?.slice(9);
        if (lang === "mermaid") return <Diagram code={plain(code).trim()} />;
        return <div className="codebox">{lang && <small>{lang}</small>}<button type="button" className="quiet" onClick={(e) => { const b = e.currentTarget; navigator.clipboard.writeText(plain(code)).then(() => { b.textContent = "已複製"; setTimeout(() => { b.textContent = "複製"; }, 1500); }); }}>複製</button><pre>{children}</pre></div>;
      },
    };
  }, [base, folder]);
  // file: and drive letters are ours to handle above; anything that could run is dropped.
  const url = (u) => (/^(javascript|vbscript|data(?!:image\/(png|jpe?g|gif|webp);)):/i.test(u.trim()) ? "" : u);

  useEffect(() => {
    const seen = {};
    setHeads([...box.current.querySelectorAll("h1, h2, h3")].map((h) => {
      const t = h.textContent.trim();
      const slug = t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s+/g, "-");
      const id = seen[slug] ? `${slug}-${seen[slug]++}` : (seen[slug] = 1, slug);
      h.id = id;
      return { id, t, n: Number(h.tagName[1]) };
    }));
  }, [body, components]);

  return (
    <div className="docwrap">
      {toc && heads.length > 3 && <nav className="toc" aria-label="目錄"><b>目錄</b>{heads.map((h) => <button type="button" key={h.id} className={`h${h.n}`} onClick={() => box.current.querySelector(`[id="${CSS.escape(h.id)}"]`)?.scrollIntoView({ behavior: "smooth" })}>{h.t}</button>)}</nav>}
      <article className="doc" ref={box}>
        {props.length > 0 && <dl className="props">{props.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        <ReactMarkdown remarkPlugins={[remarkGfm, remarkExtras]} rehypePlugins={[[rehypeHighlight, { detect: false }]]} components={components} urlTransform={url} skipHtml>{body}</ReactMarkdown>
      </article>
    </div>);
}
