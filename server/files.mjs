// Files the page may show: uploads from the owner, and results the agents point at.
// Everything stays on this PC. Reading is limited to config PREVIEW_ROOTS, by real location (junctions resolved).
import { createReadStream, createWriteStream, existsSync, mkdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { swap } from "./swap.mjs";
import { randomBytes } from "node:crypto";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { spawn } from "node:child_process";

const KINDS = {
  image: "png jpg jpeg pjpeg pjp jfif gif apng webp bmp ico cur svg avif",
  picture: "tif tiff psd heic heif icns", // the browser cannot show these: made into PNG first
  html: "html htm xhtml", md: "md markdown", pdf: "pdf",
  doc: "doc docx docm dotx rtf odt ppt pptx pptm pps ppsx odp", // LibreOffice -> PDF
  sheet: "xls xlsx xlsm xlsb ods csv tsv", parquet: "parquet",
  video: "mp4 m4v webm mov mkv avi wmv flv mpg mpeg 3gp", audio: "mp3 wav m4a aac ogg oga opus flac wma",
  font: "ttf otf woff woff2", epub: "epub", xmind: "xmind",
  archive: "zip 7z rar tar tgz gz jar apk vsix crx",
  text: "txt log json jsonl js mjs cjs jsx ts tsx py ps1 psm1 cmd bat sh css scss less xml yml yaml toml ini cfg conf c h cpp hpp cs java go rs rb php lua sql st scl awl iecst diff patch srt vtt tex r kt swift vue svelte env.example gitignore reg http",
};
const KIND = new Map(Object.entries(KINDS).flatMap(([k, v]) => v.split(" ").map((x) => [x, k])));
const TYPES = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", xhtml: "application/xhtml+xml", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg", pjpeg: "image/jpeg", pjp: "image/jpeg",
  gif: "image/gif", apng: "image/apng", webp: "image/webp", bmp: "image/bmp", ico: "image/x-icon", cur: "image/x-icon", avif: "image/avif", pdf: "application/pdf",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", webm: "video/webm", mkv: "video/x-matroska", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", wasm: "application/wasm",
};
// Never shown, never accepted as an upload: files that hold keys or passwords.
const SECRET = /(^|\/)(\.ssh|\.gnupg|\.aws|\.git|\.env(?!\.example$)[^/]*|\.npmrc|\.netrc|credentials[^/]*|[^/]*\.(key|pem|pfx|p12|kdbx|ppk)|[^/]*(token|secret)s?\.(json|txt|ya?ml)|id_(rsa|dsa|ecdsa|ed25519)[^/]*)(\/|$)/i;
const OPEN_WITH_APP = /\.(docx?|xls[xmb]?|pptx?|od[tsp]|csv|pdf|png|jpe?g|gif|webp|bmp|tiff?|psd|heic|mp4|mov|mkv|avi|mp3|wav|txt|md|epub|xmind|zip|7z|rar)$/i;

const slash = (p) => p.replaceAll("\\", "/");
const ext = (p) => extname(p).slice(1).toLowerCase();
export const kindOf = (p) => KIND.get(ext(p)) ?? "other";
const within = (file, dir) => { const a = file.toLowerCase(); const b = dir.toLowerCase().replace(/[\\/]+$/, ""); return a === b || a.startsWith(b + sep); };
const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };

export class Files {
  constructor({ dir, roots, limits, shell = (args) => spawn("explorer.exe", args, { windowsVerbatimArguments: true, detached: true, stdio: "ignore" }).unref() }) {
    Object.assign(this, { dir, limits, shell });
    mkdirSync(dir, { recursive: true });
    this.roots = [dir, ...roots].map(real).filter(Boolean);
    this.tickets = new Map(); // ticket -> { file, dir, seen }
    this.byFile = new Map();
  }

  // The real path of a file that may be shown, or an error in words the owner can use.
  check(path) {
    if (typeof path !== "string" || !path || path.includes("\0")) throw new Error("沒有指定檔案");
    const file = real(resolve(path));
    if (!file) throw new Error("找不到這個檔案");
    if (!this.roots.some((r) => within(file, r))) throw new Error("這個位置不在可以預覽的範圍（config.mjs 的 PREVIEW_ROOTS）");
    if (SECRET.test(slash(file))) throw new Error("這個檔案可能放了金鑰或密碼，不顯示");
    const st = statSync(file);
    if (!st.isFile()) throw new Error("這是資料夾，不是檔案");
    return { file, size: st.size, mtime: Math.round(st.mtimeMs) };
  }

  describe(path) {
    const { file, size } = this.check(path);
    return { path: slash(resolve(path)), name: basename(file), size, kind: kindOf(file) };
  }

  // Paths written in a message: `code`, (links), or plain. The longest one that exists wins, so spaces are fine.
  find(text) {
    const out = new Map();
    const add = (raw) => {
      let p = raw.trim().replace(/^<|>$/g, "").replace(/^file:\/\/\/?/i, "");
      if (/%[0-9a-f]{2}/i.test(p)) try { p = decodeURIComponent(p); } catch { /* keep as written */ }
      p = p.replace(/(#L\d+(-L?\d+)?|:\d+(-\d+)?)$/, "");
      if (!/^[A-Za-z]:[\\/]/.test(p)) return false;
      try { const d = this.describe(p); out.set(d.path.toLowerCase(), d); return true; } catch { return false; }
    };
    for (const m of text.matchAll(/`([^`\n]+)`|\]\(<([^>\n]+)>\)|\]\(([^)\n]+)\)/g)) add(m[1] ?? m[2] ?? m[3]);
    for (const line of text.split("\n")) {
      for (const m of line.matchAll(/(?<![A-Za-z])[A-Za-z]:[\\/]/g)) {
        const rest = line.slice(m.index, m.index + 400).split(/["<>|*?`]/)[0];
        const ends = [...rest.matchAll(/\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])/g)].slice(0, 8).map((e) => e.index + e[0].length).reverse();
        for (const e of ends) if (add(rest.slice(0, e))) break;
      }
    }
    return [...out.values()];
  }

  // A ticket opens one file and the files beside it (a page needs its pictures and scripts), nothing above.
  ticket(path, trusted = false) {
    const c = trusted ? { file: real(path), ...(({ size, mtimeMs }) => ({ size, mtime: Math.round(mtimeMs) }))(statSync(path)) } : this.check(path);
    let t = this.byFile.get(c.file);
    if (!t) {
      t = randomBytes(18).toString("base64url");
      this.byFile.set(c.file, t);
      this.tickets.set(t, { file: c.file, dir: dirname(c.file), seen: new Set([c.file]) });
      if (this.tickets.size > 1000) { const [k, v] = this.tickets.entries().next().value; this.tickets.delete(k); this.byFile.delete(v.file); }
    }
    return { ticket: t, base: `/view/${t}/`, url: `/view/${t}/${encodeURIComponent(basename(c.file))}`, name: basename(c.file), kind: kindOf(c.file), size: c.size, mtime: c.mtime, path: slash(trusted ? c.file : resolve(path)) };
  }

  // An unpacked book: chapters live in subfolders and share pictures.
  ticketDir(dir) {
    const root = real(dir);
    const t = randomBytes(18).toString("base64url");
    this.tickets.set(t, { file: root, dir: root, seen: new Set() });
    return `/view/${t}/`;
  }

  // Newest change among the file and everything the page loaded with it.
  changed(ticket) {
    const t = this.tickets.get(ticket);
    if (!t) return null;
    let m = 0;
    for (const f of t.seen) try { m = Math.max(m, statSync(f).mtimeMs); } catch { /* being replaced */ }
    return Math.round(m);
  }

  async save(room, name, req) {
    const max = this.limits.maxMB * 1024 * 1024;
    if (Number(req.headers["content-length"]) > max) throw new Error(`檔案太大（上限 ${this.limits.maxMB} MB）`);
    let clean = basename(String(name).replaceAll("\\", "/")).replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "").slice(-120).replace(/^\.+/, "") || "檔案";
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean)) clean = `_${clean}`;
    if (SECRET.test(clean) || SECRET.test(basename(String(name)))) throw new Error("看起來是金鑰或密碼檔，不收。請不要把它交給代理");
    const folder = join(this.dir, room);
    mkdirSync(folder, { recursive: true });
    const e = extname(clean);
    let path = join(folder, clean);
    for (let i = 2; existsSync(path); i++) path = join(folder, `${clean.slice(0, clean.length - e.length)} (${i})${e}`);
    const part = `${path}.${randomBytes(3).toString("hex")}.part`;
    let size = 0;
    try {
      await new Promise((ok, bad) => {
        const out = createWriteStream(part, { flags: "wx" });
        req.on("data", (b) => { size += b.length; if (size > max) { bad(new Error(`檔案太大（上限 ${this.limits.maxMB} MB）`)); out.destroy(); } });
        req.on("aborted", () => bad(new Error("上傳中斷")));
        req.on("error", bad); out.on("error", bad); out.on("finish", ok);
        req.pipe(out);
      });
      if (!size) throw new Error("檔案是空的");
      swap(part, path);
    } catch (err) { rmSync(part, { force: true }); throw err; }
    return this.describe(path);
  }

  // Opens Explorer, or the program Windows uses for that kind of file. Nothing that can run code.
  reveal(path, how) {
    const { file } = this.check(path);
    if (how === "app") {
      if (!OPEN_WITH_APP.test(file)) throw new Error("這種檔案不從這裡開啟，請按「所在資料夾」");
      this.shell([`"${file}"`]);
    } else this.shell([`/select,"${file}"`]);
  }

  // GET /view/<ticket>/<path beside the file>
  serve(path, query, req, res) {
    const [, , ticket, ...rest] = path.split("/");
    const t = this.tickets.get(ticket);
    const no = (code, text) => { res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" }); res.end(text); };
    if (!t) return no(404, "預覽已失效，請重新打開");
    const file = real(resolve(t.dir, rest.join("/")));
    if (!file || !within(file, t.dir) || SECRET.test(slash(file))) return no(404, "not found");
    const st = statSync(file);
    if (!st.isFile()) return no(404, "not found");
    if (t.seen.size < 200) t.seen.add(file);
    const e = ext(file);
    // A page made by an agent runs in a sandbox: its own scripts work, but it is a stranger to the chat page.
    const net = query.get("net") === "1" ? " https: http:" : "";
    const csp = `sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'${net}; frame-ancestors 'self'; form-action 'none'`;
    const headers = {
      "Content-Type": TYPES[e] ?? (kindOf(file) === "text" || kindOf(file) === "md" || e === "csv" || e === "tsv" ? "text/plain" : "application/octet-stream"),
      ...(e !== "pdf" && { "Content-Security-Policy": csp }), // the browser's PDF viewer does not start in a sandbox
      "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-cache",
      "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin", "Accept-Ranges": "bytes",
    };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    let from = 0;
    let to = st.size - 1;
    if (m && (m[1] || m[2])) {
      if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])); } else from = Math.max(0, st.size - Number(m[2]));
      if (from > to) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${from}-${to}/${st.size}`, "Content-Length": to - from + 1 });
    } else res.writeHead(200, { ...headers, "Content-Length": st.size });
    if (!st.size) return res.end();
    const s = createReadStream(file, { start: from, end: to });
    s.on("error", () => res.destroy());
    res.on("close", () => s.destroy());
    s.pipe(res);
  }
}
