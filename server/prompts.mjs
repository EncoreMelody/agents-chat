// Every fixed text the agents get. The originals are files (AGENT_RULES.md, prompts/) and LENGTHS in
// config.mjs; what the owner changes on the page is kept apart in data/prompts.json, so an update of
// the originals never overwrites it.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { swap } from "./swap.mjs";
import { join } from "node:path";

const CARDS = /<!-- COMPONENTS -->[\s\S]*<!-- \/COMPONENTS -->/;
const lf = (s) => s.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").trimEnd();
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

// codes: what gets filled in, [what it stands for, may it be left out?]. says: words the bridge itself looks for.
const PARTS = [
  { id: "rules", label: "群聊規則", file: "AGENT_RULES.md", max: 20000,
    about: "最主要的一份：怎麼回覆、什麼時候可以叫醒別人、誰說了算、安全規定、派工和卡片的寫法。代理第一次被叫醒時會讀，你改過之後會提醒它們重讀。「Who decides」和「Safety」兩段是用來防止代理自己按同意、把金鑰或客戶資料貼出來，改之前先想一下。",
    codes: { cards: ["可以用的卡片清單，程式自動產生", true] } },
  { id: "wake", label: "每次叫醒的說明", file: "prompts/wake.md", max: 6000,
    about: "每點名一次就寫一份給它看，裡面有房間、對話和「怎麼回話」。",
    codes: {
      me: ["這位代理的代號", true], room: ["房間", true], members: ["房間成員", true], handoffs: ["還能轉手幾次", true],
      rules: ["群聊規則的檔案位置"], ack: ["先回一句「收到，準備做什麼」要寫到哪個檔。拿掉的話，代理會做完才出聲", true], reply: ["回覆要寫到哪個檔"], header: ["回覆檔開頭的固定格式"],
      how: ["後台設定的回覆長度、共用指示和角色卡"], messages: ["對話內容"],
    } },
  { id: "line", label: "打進終端的那一行", file: "prompts/line.txt", max: 500, oneLine: true,
    about: "橋接器在代理的終端打的唯一一行字。只能一行、只能用英文，而且要用英文字母開頭，不然有的終端會把它當成指令。",
    codes: { inbox: ["上面那份說明的檔案位置"], reply: ["回覆要寫到哪個檔", true], rules: ["群聊規則的檔案位置", true] } },
  { id: "page", label: "齊閱的說明", file: "prompts/page.md", max: 6000, says: ['"do"'],
    about: "房間開著齊閱時，接在「每次叫醒的說明」後面。告訴代理你正在看哪一頁、內容放在哪，以及它能在那一頁做什麼。",
    codes: {
      no: ["這一頁的編號"], others: ["同一個視窗裡的其他頁"], title: ["網頁的標題"], url: ["網址"], where: ["捲到哪裡", true], files: ["抓下來的文字和畫面"], view: ["你螢幕上看得到的文字", true], selected: ["你選取的文字", true],
      request: ["代理要做動作時寫到哪個檔"], answer: ["動作的結果在哪個檔"], max: ["一次最多讀幾個連結", true], gap: ["每頁間隔幾秒", true], moves: ["每次被點名最多翻頁和點按幾次", true],
    } },
  { id: "relay", label: "給 Hermes 和 OpenClaw 的說明", file: "prompts/relay.md", max: 6000,
    about: "Hermes 和 OpenClaw 住在容器裡，看不到這台電腦的資料夾，由傳話程式把上面兩份內容包在這一段裡交給它們，再幫它們把回答貼回來。只有這兩位會收到。",
    codes: { me: ["這位代理的代號", true], in: ["附件在容器裡的位置"], out: ["要交出來的檔案放哪裡"], rules: ["群聊規則全文，規則沒變就只提醒一句"], inbox: ["「每次叫醒的說明」的全部內容"] } },
  { id: "look", label: "請小幫手看圖的說明", file: "prompts/look.md", max: 6000,
    about: "Hermes 收不到圖片，所以先請 agy 看圖。這是寫給 agy 的話，決定它要看多仔細。",
    codes: { files: ["要看的圖片檔名"], question: ["你在群裡問的話"] } },
  { id: "pictures", label: "把看圖結果交給 Hermes 的說明", file: "prompts/pictures.md", max: 6000, says: ["LOOK:"],
    about: "接在 Hermes 收到的訊息後面。它覺得不夠清楚時會回一行 LOOK:，傳話程式就再看一次，所以這個字要留著。",
    codes: { seen: ["小幫手看到的內容"] } },
  { id: "task", label: "派工單", file: "prompts/task.md", max: 6000, says: ["RESULT.md", "STATUS:"],
    about: "勾「派工」時寫給代理的 TASK.md。橋接器靠 RESULT.md 裡的 STATUS: 那一行判斷有沒有交卷，所以這兩個字要留著。",
    codes: { id: ["工單編號", true], title: ["標題", true], body: ["你寫的內容"], files: ["附件清單"], folder: ["工作資料夾"] } },
  { id: "dispatch", label: "派工時貼在群裡的話", file: "prompts/dispatch.md", max: 2000,
    about: "派工時用你的名義貼在房間裡的訊息，代理也會看到。",
    codes: { title: ["標題", true], body: ["你寫的內容"], folder: ["工作資料夾"] } },
];

export class Prompts {
  constructor({ path, root, lengths }) {
    this.path = path;
    const rules = lf(readFileSync(join(root, "AGENT_RULES.md"), "utf8"));
    this.cards = CARDS.exec(rules)?.[0].replace(/<!-- \/?COMPONENTS -->\n?/g, "").trim() ?? "";
    this.parts = [
      ...PARTS.map((p) => ({ ...p, original: p.id === "rules" ? rules.replace(CARDS, () => "{cards}") : lf(readFileSync(join(root, p.file), "utf8")) })),
      ...Object.entries(lengths).map(([id, l]) => ({ id: `length-${id}`, label: `回覆長度「${l.label}」`, max: 1000, codes: {}, original: l.prompt,
        about: `後台選「${l.label}」時，寫給代理看的話。` })),
    ];
    this.mine = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}; // id -> { text, base }
  }

  part(id) {
    const p = this.parts.find((x) => x.id === id);
    if (!p) throw new Error("沒有這一段提示詞");
    return p;
  }
  // An update may ask for a code that the owner's older text does not have: then the original is used.
  unfit(p) { try { if (this.mine[p.id]) this.check(p, this.mine[p.id].text); return null; } catch (e) { return e.message; } }
  text(id) { const p = this.part(id); return this.mine[id] && !this.unfit(p) ? this.mine[id].text : p.original; }

  // One pass, so a code typed inside a chat message stays as it is.
  fill(id, values) {
    const { codes } = this.part(id);
    return this.text(id).replace(/\{([a-z]+)\}/g, (all, k) => (Object.hasOwn(codes, k) ? String(values[k] ?? "") : all));
  }
  rules() { return this.fill("rules", { cards: this.cards }); }
  rulesMark() { return hash(this.rules()); }

  // text null = back to the original
  save(id, text) {
    const p = this.part(id);
    const next = { ...this.mine };
    delete next[id];
    if (text !== null) {
      if (typeof text !== "string") throw new Error("格式不對");
      const s = lf(text);
      this.check(p, s);
      if (s !== p.original) next[id] = { text: s, base: hash(p.original) };
    }
    writeFileSync(`${this.path}.tmp`, JSON.stringify(next, null, 1));
    swap(`${this.path}.tmp`, this.path);
    this.mine = next;
  }
  check(p, s) {
    if (!s.trim()) throw new Error("不能是空的。想用原本的，按「換回原版」");
    if (s.length > p.max) throw new Error(`太長（${s.length} 字，上限 ${p.max} 字）`);
    const lost = Object.entries(p.codes).filter(([k, [, free]]) => !free && !s.includes(`{${k}}`));
    if (lost.length) throw new Error(`少了 ${lost.map(([k, [what]]) => `{${k}}（${what}）`).join("、")}，代理會收不到或交不了`);
    const gone = (p.says ?? []).filter((w) => !s.includes(w));
    if (gone.length) throw new Error(`要保留「${gone.join("」「")}」，橋接器靠它收件`);
    const odd = [...s.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]).find((k) => !Object.hasOwn(p.codes, k));
    if (odd) throw new Error(`這一段沒有 {${odd}} 這個代碼，是不是打錯了`);
    if (p.oneLine && !/^[A-Za-z][\x20-\x7e]*$/.test(s)) throw new Error("只能一行，只能用英文和半形符號，而且要用英文字母開頭");
  }

  list(preview) {
    return this.parts.map((p) => ({
      id: p.id, label: p.label, about: p.about, max: p.max, oneLine: Boolean(p.oneLine), original: p.original, text: this.mine[p.id]?.text ?? p.original, unfit: this.unfit(p),
      changed: Boolean(this.mine[p.id]), outdated: Boolean(this.mine[p.id]) && this.mine[p.id].base !== hash(p.original),
      codes: Object.entries(p.codes).map(([k, [means, free]]) => ({ code: `{${k}}`, means, must: !free })),
      preview: Object.keys(p.codes).length ? preview(p.id) : null,
    }));
  }
}
