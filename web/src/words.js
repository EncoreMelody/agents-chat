export function stateWord(a) {
  if (a.launching === "starting") return "正在開…";
  if (a.launching === "queued") return "排隊等著開";
  if (!a.online) return a.launchError ? "沒開成功" : "不在場";
  if (a.silent) return "沒回報狀態";
  if (a.attention || a.state === "blocked") return "等你回答";
  return { working: "忙碌中", idle: "有空", done: "有空", error: "出錯了", unknown: "還沒回報狀態" }[a.state] ?? a.state;
}
export function tone(a) {
  if (a.launching) return "wait";
  if (!a.online) return a.launchError ? "bad" : "off";
  if (a.attention || a.state === "blocked" || a.state === "error") return "bad";
  return a.state === "working" ? "busy" : a.state === "unknown" ? "wait" : "ok";
}
// ---- what stands beside the small scene while an agent works; change the words as you like, then npm run build ----
export const STEPS = {
  wait: "有空，馬上送過去",
  busy: "正在忙別的，忙完就輪到這則",
  away: "不在場，叫起來之後才會看到",
  send: "收到通知了，正要打開",
  read: "正在讀你的訊息",
  work: "動工中",
  end: "回答好了，正在收尾",
  ask: "停著等你回答，問題在「等你回答」那一欄",
};
// ---- 齊閱: the line above the conversation ----
export const PAGE_WORDS = {
  drop: "放開，大家一起看這一頁",
  hint: "貼上網址，或直接把網址拖進房間",
  go: "一起看",
  opening: "正在打開網頁…",
  nobody: "還沒有代理看過，@ 到誰就給誰",
  freeWhy: "免費模型的公司可能拿內容去訓練。登入後的私人頁面、有客戶資料的頁面不要勾",
  showWhy: "把網頁視窗叫到前面，和群聊左右並排",
  other: "在同一個視窗多開一頁。也可以直接把網址拖進房間",
  endWhy: "關掉網頁視窗和裡面的每一頁，代理也看不到了",
  unfold: "看每一頁的清單。網頁視窗裡的分頁都在裡面，代理可以照編號去讀",
  fold: "收起清單",
  now: "目前分頁",
  front: "把這一頁叫到前面",
  removeWhy: "移除這一頁（也會關掉它的分頁）",
};
export const since = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`; };
export const clock = (ts) => new Date(ts).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });

// What the usual answers in a terminal mean. Only wording that is certain; anything else is shown as it is.
export function gloss(label) {
  if (/^Yes\b.*auto mode/i.test(label)) return "可以，並切換成自動模式（以後大多不再問）";
  if (/^Yes\b.*(don.t ask again|always allow|allow all|during this session|for this session)/i.test(label)) return "可以，以後同類的不再問";
  if (/^(Yes|Yes, proceed|Allow once|Yes, allow once)(\s*\(\w+\))?$/i.test(label)) return "可以，只有這次";
  if (/^No\b/i.test(label)) return "不可以";
  return null;
}
