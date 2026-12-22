// Turns files a browser cannot show into something it can, with programs already on this PC.
// Results are kept in data/preview-cache, named after the file, its size and its time.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const run = (exe, args, { timeout = 120000, cwd } = {}) => new Promise((ok, bad) => {
  execFile(exe, args, { cwd, timeout, windowsHide: true, maxBuffer: 64 << 20, encoding: "buffer" }, (e, out, err) => {
    if (!e) return ok(out);
    bad(new Error(e.code === "ENOENT" ? `找不到程式 ${exe}` : e.killed ? "轉檔太久，已經停止" : `轉檔失敗：${decode(err).trim().split("\n").at(-1)?.slice(0, 200) || e.message.slice(0, 200)}`));
  });
});

// UTF-8, or Big5 for old files.
export function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { return new TextDecoder("big5").decode(buf); }
}

export function parseCsv(text, comma = ",", max = 1000) {
  const rows = [];
  let row = [], cell = "", quoted = false, total = 0;
  const endRow = () => { row.push(cell); cell = ""; if (row.length > 1 || row[0] !== "") { total++; if (rows.length < max) rows.push(row); } row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && cell === "") quoted = true;
    else if (c === comma) { row.push(cell); cell = ""; }
    else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) endRow();
  return { rows, total };
}

const walk = (t, depth, out) => { out.push(`${"  ".repeat(depth)}- ${String(t.title ?? "").replace(/\s+/g, " ").trim() || "（空白）"}`); for (const c of t.children?.attached ?? []) walk(c, depth + 1, out); };

export class Converter {
  constructor({ cache, tools, limits, keepDays = 7 }) {
    Object.assign(this, { cache, tools, limits });
    mkdirSync(cache, { recursive: true });
    this.line = Promise.resolve(); // one conversion at a time: they are heavy
    this.running = new Map();
    for (const d of readdirSync(cache)) if (/^[0-9a-f]{40}$/.test(d) && Date.now() - statSync(join(cache, d)).mtimeMs > keepDays * 86400_000) rmSync(join(cache, d), { recursive: true, force: true });
  }

  // Runs make(dir) once per file version; the folder is only kept when it worked.
  once(file, what, make) {
    const st = statSync(file);
    const key = createHash("sha1").update(`${what}|${file}|${st.size}|${st.mtimeMs}`).digest("hex");
    const dir = join(this.cache, key);
    if (existsSync(join(dir, ".ok"))) return Promise.resolve(dir);
    if (this.running.has(key)) return this.running.get(key);
    const job = this.line.then(async () => {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      try { await make(dir); writeFileSync(join(dir, ".ok"), ""); return dir; } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
    });
    this.line = job.catch(() => {});
    this.running.set(key, job);
    job.catch(() => {}).finally(() => this.running.delete(key));
    return job;
  }

  // Its own profile, so it neither disturbs nor waits for a LibreOffice the owner has open. Macros stay off.
  office(file, to, dir) {
    const input = join(dir, `in${extname(file)}`); // a copy: the original may be open in Excel
    copyFileSync(file, input);
    return run(this.tools.soffice, [`-env:UserInstallation=${pathToFileURL(join(this.cache, "lo-profile")).href}`, "--headless", "--norestore", "--convert-to", to, "--outdir", dir, input])
      .finally(() => rmSync(input, { force: true }));
  }

  async pdf(file) {
    const dir = await this.once(file, "pdf", async (d) => { await this.office(file, "pdf", d); if (!existsSync(join(d, "in.pdf"))) throw new Error("LibreOffice 打不開這個檔案（可能有密碼或已損壞）"); });
    return join(dir, "in.pdf");
  }

  async sheets(file) {
    const max = this.limits.maxRows;
    const e = extname(file).toLowerCase();
    if (e === ".csv" || e === ".tsv") return [{ name: basename(file), ...parseCsv(decode(readFileSync(file)).replace(/^\uFEFF/, ""), e === ".tsv" ? "\t" : ",", max) }];
    const dir = await this.once(file, "csv", async (d) => {
      await this.office(file, "csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1", d);
      if (!readdirSync(d).some((f) => f.endsWith(".csv"))) throw new Error("LibreOffice 打不開這個檔案（可能有密碼或已損壞）");
    });
    return readdirSync(dir).filter((f) => f.endsWith(".csv")).map((f) => ({ f, at: statSync(join(dir, f)).birthtimeMs })).sort((a, b) => a.at - b.at)
      .map(({ f }) => ({ name: f.replace(/^in-/, "").replace(/\.csv$/, ""), ...parseCsv(readFileSync(join(dir, f), "utf8").replace(/^\uFEFF/, ""), ",", max) }));
  }

  async parquet(file) {
    const { asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects } = await import("hyparquet");
    const { compressors } = await import("hyparquet-compressors");
    const buf = await asyncBufferFromFile(file);
    const meta = await parquetMetadataAsync(buf);
    const total = Number(meta.num_rows);
    const objects = await parquetReadObjects({ file: buf, metadata: meta, compressors, rowStart: 0, rowEnd: Math.min(total, this.limits.maxRows) });
    const cols = Object.keys(objects[0] ?? {});
    const show = (v) => (v == null ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x)) : String(v));
    return [{ name: basename(file), total: total + 1, rows: [cols, ...objects.map((o) => cols.map((c) => show(o[c])))] }];
  }

  async png(file) {
    const dir = await this.once(file, "png", async (d) => {
      const out = join(d, "out.png");
      if (/\.icns$/i.test(file)) {
        const b = readFileSync(file);
        let best = null;
        for (let at = 8; at + 8 <= b.length;) { const n = b.readUInt32BE(at + 4); if (n < 8) break; const x = b.subarray(at + 8, at + n); if (x.subarray(1, 4).toString() === "PNG" && (!best || x.length > best.length)) best = x; at += n; }
        if (!best) throw new Error("這個 icns 裡沒有 PNG 圖");
        writeFileSync(out, best);
      } else await run(this.tools.ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-i", file, "-frames:v", "1", "-update", "1", out]);
    });
    return join(dir, "out.png");
  }

  async mp4(file) {
    const dir = await this.once(file, "mp4", (d) => run(this.tools.ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-i", file, "-map", "0:v:0?", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-vf", "scale=trunc(min(iw\\,1920)/2)*2:-2", "-c:a", "aac", "-movflags", "+faststart", join(d, "out.mp4")], { timeout: this.limits.videoMinutes * 60000 }));
    return join(dir, "out.mp4");
  }

  // tar.exe of Windows reads zip, 7z, rar, tar and gz. It prints in the console's code page (Big5 here).
  async list(file) {
    const out = decode(await run(this.tools.tar, ["-tvf", file], { timeout: 60000 }));
    const all = out.split(/\r?\n/).map((l) => /^(\S)\S*\s+\S+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s(.*)$/.exec(l)).filter(Boolean).map((m) => ({ dir: m[1] === "d", size: Number(m[2]), name: m[3] }));
    return { total: all.length, bytes: all.reduce((n, x) => n + x.size, 0), items: all.slice(0, this.limits.maxRows) };
  }

  async unpack(file) {
    const { bytes } = await this.list(file);
    if (bytes > this.limits.unpackMB * 1024 * 1024) throw new Error(`解開後太大（上限 ${this.limits.unpackMB} MB）`);
    return this.once(file, "unpack", (d) => run(this.tools.tar, ["-xf", file, "-C", d], { timeout: 60000 }));
  }

  async epub(file) {
    const dir = await this.unpack(file);
    const opf = /full-path="([^"]+)"/.exec(readFileSync(join(dir, "META-INF", "container.xml"), "utf8"))?.[1];
    if (!opf) throw new Error("這本 EPUB 沒有目錄檔");
    const xml = readFileSync(join(dir, opf), "utf8");
    const attr = (tag, k) => new RegExp(`\\b${k}="([^"]*)"`).exec(tag)?.[1];
    const href = Object.fromEntries([...xml.matchAll(/<(?:\w+:)?item\b[^>]*>/g)].map(([t]) => [attr(t, "id"), attr(t, "href")]));
    const base = opf.includes("/") ? opf.slice(0, opf.lastIndexOf("/") + 1) : "";
    const chapters = [...xml.matchAll(/<(?:\w+:)?itemref\b[^>]*>/g)].map(([t]) => href[attr(t, "idref")]).filter(Boolean).map((h) => {
      const rel = base + decodeURIComponent(h);
      let title = null;
      try { const s = readFileSync(join(dir, rel), "utf8"); title = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(s)?.[1] ?? /<title>([\s\S]*?)<\/title>/i.exec(s)?.[1]; } catch { return null; }
      return { rel, title: title?.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || rel.split("/").at(-1) };
    }).filter(Boolean);
    if (!chapters.length) throw new Error("這本 EPUB 沒有內容");
    return { dir, chapters };
  }

  async xmind(file) {
    const dir = await this.unpack(file);
    if (existsSync(join(dir, "content.json"))) {
      return JSON.parse(readFileSync(join(dir, "content.json"), "utf8")).map((s) => { const out = [`## ${s.title ?? "心智圖"}`, ""]; walk(s.rootTopic, 0, out); return out.join("\n"); }).join("\n\n");
    }
    const out = [];
    let depth = -1;
    for (const m of readFileSync(join(dir, "content.xml"), "utf8").matchAll(/<(\/?)topic\b[^>]*?(\/?)>|<title\b[^>]*>([\s\S]*?)<\/title>/g)) {
      if (m[3] != null) out.push(depth < 0 ? `\n## ${m[3]}\n` : `${"  ".repeat(depth)}- ${m[3].replace(/\s+/g, " ")}`);
      else if (m[1]) depth--; else if (!m[2]) depth++;
    }
    return out.join("\n");
  }
}
