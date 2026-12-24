// Everything the page does with files: upload, open, read, watch.
import { token } from "./bus.js";

async function api(path, { body, headers } = {}) {
  let r;
  try { r = await fetch(path, { method: "POST", headers: { "x-chat-token": token(), ...headers }, body }); } catch { throw new Error("和橋接器斷線了"); }
  const v = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(v.error ?? `HTTP ${r.status}`);
  return v;
}
const json = (path, v) => api(path, { body: JSON.stringify(v) });

export const openFile = (path) => json("/api/open", { path });
export const content = (path, as) => json("/api/content", { path, as });
export const changed = async (ticket) => (await api(`/api/changed?ticket=${ticket}`)).mtime;
export const askOf = (name) => json("/api/ask", { name });
export const answer = (v) => json("/api/answer", v);
export const personas = () => api("/api/personas");
export const savePersona = (v) => json("/api/personas/save", v);
export const prompts = () => api("/api/prompts").then((v) => v.parts);
export const savePrompt = (id, text) => json("/api/prompts/save", { id, text }).then((v) => v.parts);
export const models = () => api("/api/models").then((v) => v.models);
export const modelList = (name, again) => json("/api/models/list", { name, again });
export const setModel = (v) => json("/api/models/set", v);
export const pastTalks = () => api("/api/sessions").then((v) => v.sessions);
export const bringBack = (no, where = {}) => json("/api/sessions/resume", { no, ...where }); // where: {} its own room, { room }, or { title, confidential } for a new one; leave: out of the other rooms
export const outsideTalks = () => api("/api/outside").then((v) => v.talks);
export const bringIn = (of, id, go, where) => json("/api/outside/attach", { of, id, go, ...where }); // go: the conversation itself, otherwise a copy
export const sharePage = (v) => json("/api/page", v); // do: open, show, free, remove, close
export const renew = (name) => json("/api/renew", { name });
export const reveal = (path, how) => json("/api/reveal", { path, how });

// XMLHttpRequest, because fetch cannot tell how much was sent.
export function upload(room, file, name, onPart) {
  return new Promise((ok, bad) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/upload?room=${encodeURIComponent(room)}&name=${encodeURIComponent(name)}`);
    x.setRequestHeader("x-chat-token", token());
    x.upload.onprogress = (e) => e.lengthComputable && onPart(Math.round((e.loaded / e.total) * 100));
    x.onerror = () => bad(new Error("上傳中斷"));
    x.onload = () => { let v; try { v = JSON.parse(x.responseText); } catch { v = {}; } if (v.ok) ok(v.file); else bad(new Error(v.error ?? `HTTP ${x.status}`)); };
    x.send(file);
  });
}

export const sizeWord = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const KIND_WORD = { image: "圖片", picture: "圖片", html: "網頁", md: "文件", pdf: "PDF", doc: "Office", sheet: "表格", parquet: "表格", video: "影片", audio: "聲音", font: "字型", epub: "電子書", xmind: "心智圖", archive: "壓縮檔", text: "文字", url: "網址", other: "檔案" };

// One place that knows how to open the preview; the app sets it.
let opener = () => {};
export const setOpener = (f) => { opener = f; };
export const show = (what) => opener(what);
