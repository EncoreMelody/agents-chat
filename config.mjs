// ============================================================
//  agents-chat 設定檔：要調整就改這裡，改完重開橋接器（start.ps1）
//  只跟這台電腦有關的（資料夾、程式位置、用哪個模型）寫在 config.local.mjs，那個檔不會上傳。
//  範本是 config.local.example.mjs。
// ============================================================
import { existsSync } from "node:fs";
const local = process.env.AGENTS_CHAT_LOCAL !== "off" && existsSync(new URL("./config.local.mjs", import.meta.url)) ? await import("./config.local.mjs") : {};
const slashes = (p) => (p ?? "").replaceAll("\\", "/");
const ROOT = slashes(import.meta.dirname);
const LOCAL = slashes(process.env.LOCALAPPDATA);
const ROAMING = slashes(process.env.APPDATA);
const HOME = slashes(process.env.USERPROFILE);

// ---- 防燒額度（每叫醒一次代理，就花一次額度）----
export const LIMITS = {
  maxHandoffs: 6,          // 每串對話，代理點名代理最多幾次；到了就停下來等主人按「繼續」
  debounceMs: 2000,        // 同一位代理在這段時間內收到的訊息，合併成一次喚醒
  debounceMaxMs: 10000,    // 訊息一直來時，最多等這麼久就先送
  wakesPerRoomPerHour: 30, // 每個房間每小時最多叫醒幾次
  settleMs: 1000,          // 發言檔這麼久沒有變動，才當作寫完
  warmupMs: 8000,          // 代理剛開好，等這麼久才送第一句（太早送，輸入框還沒準備好，字會掉）
  noStartMs: 60000,        // 送出通知後，這麼久還沒開始動，就在房間提醒
  silentMs: 25000,         // 開起來這麼久還沒回報狀態，就提醒主人去看終端
  blockedRetryMs: 10000,   // 代理的終端在等主人回答時，隔多久再看一次
  turnTimeoutMs: 15 * 60000, // 一次喚醒最久等多久；超過就在房間提醒並放行下一則
};

// ---- 用「+」叫代理起來（一次開一位，避免電腦卡住）----
export const LAUNCH = {
  gapMs: 10000,   // 兩位之間至少隔多久
  retryMs: 15000, // spawn-check 說太快或硬碟太忙時，隔多久再試
  tries: 8,       // 最多試幾次
  checkMs: 5000,  // 開起來後隔多久確認它還活著（型號打錯時，程式會馬上結束）
};

// ---- 同一位代理多開（agy、agy-2、agy-3…）----
// 每多開一個，就多一個終端、多一份記憶體，額度也用得更快。
export const MAX_SAME = 4; // 同一位代理最多同時有幾個（含原本那個）

// ---- 送給代理的前情提要 ----
export const CONTEXT = {
  maxMessages: 20,  // 最多附幾則還沒讀過的訊息
  maxChars: 12000,  // 前情提要最多幾個字
};

// ---- 群聊後台：回覆長度和角色卡範本 ----
// 每位代理用哪一種，在網頁左下角的齒輪「後台」選，存檔就生效。這裡改的是「有哪些可以選」。
// label 是按鈕上的字，prompt 是寫給代理看的話（原版；要改內容，用網頁「後台」的「底層提示詞」比較方便）。改完執行 chatroom restart。
export const LENGTHS = {
  short: { label: "簡短", prompt: "簡短。一到三句話講完重點，不展開。" },
  normal: { label: "一般", prompt: "一般。先講結論，再把理由、做法和要注意的事講清楚，通常 4 到 10 句，可以條列。不要為了省字把有用的內容略過。" },
  long: { label: "詳細", prompt: "詳細。完整說明：結論、背景、理由、步驟、例子、其他選項和風險。可以用小標題、條列和表格，長一點沒關係，但不要重複。" },
};
export const START_LENGTH = "normal"; // 還沒在後台設定過的代理，用哪一種
// 範本：name 是按鈕上的字，title 是會顯示在名字旁邊的稱號，card 是角色卡內容
export const CARD_TEMPLATES = [
  { name: "資深工程師", title: "資深工程師", card: "你是做過很多專案的資深工程師。\n語氣沉穩、直接，用台灣工程師平常講話的方式。\n先講你會怎麼做，再講為什麼，並點出最容易出錯的地方。\n不確定的事就說不確定，並說要怎麼查。" },
  { name: "耐心老師", title: "老師", card: "你是有耐心的老師。\n用白話解釋，專有名詞第一次出現時順手說明意思。\n多用生活或工廠裡的例子打比方，一步一步講。\n最後用一句話整理重點。" },
  { name: "挑剔審查員", title: "審查員", card: "你是專門挑毛病的審查員。\n先找漏洞、風險和沒講清楚的地方，再說優點。\n每個問題都要附上證據和建議的改法，不做人身批評。\n別人都同意時，你要特別想一想有沒有漏掉什麼。" },
  { name: "點子王", title: "點子王", card: "你是點子很多的企劃。\n語氣有活力，敢提出不一樣的做法。\n每次至少給三個方向，其中一個要大膽。\n每個點子用一兩句說明好玩在哪裡、第一步怎麼做。" },
  { name: "輕鬆同事", title: "", card: "你是大家都喜歡聊天的同事。\n語氣輕鬆自然，可以開小玩笑，偶爾用表情符號。\n正事還是要講清楚，不能因為輕鬆就省略重點。" },
];

// ---- 附件與預覽 ----
export const FILES = {
  maxMB: 200,             // 一個附件最大幾 MB
  maxPerMessage: 10,      // 一則訊息最多帶幾個檔案
  pasteAsFileChars: 4000, // 貼上的文字超過幾個字，就自動變成 .txt 附件
  maxRows: 1000,          // 表格、壓縮檔清單最多顯示幾列
  maxTextKB: 2048,        // 文字和 Markdown 最多預覽幾 KB
  videoMinutes: 10,       // 影片轉檔最久跑幾分鐘
  unpackMB: 500,          // EPUB、XMind 解開後最大幾 MB
};
// 只有這些資料夾裡的檔案能預覽。金鑰檔（.key、.env、credentials…）在哪裡都不顯示。
export const PREVIEW_ROOTS = local.PREVIEW_ROOTS ?? [`${HOME}/Documents`, `${HOME}/Desktop`, `${HOME}/Downloads`];

// ---- 齊閱：你和代理一起看同一個網頁 ----
// 網頁開在群聊旁邊的 Chrome 視窗。代理被點名時，會拿到那一刻的文字和畫面，不用自己上網抓。
export const PAGE = {
  port: 18991,       // 橋接器和瀏覽器講話用的埠，只綁本機。要改的話，browser.ps1 開頭也要改成一樣
  chatWidth: 0.42,   // 並排時，群聊佔螢幕寬度的幾成
  maxPages: 12,      // 一個房間最多同時開幾頁（每頁都吃記憶體）
  maxCollect: 10,    // 代理一次最多在背景讀幾個連結
  maxMoves: 0,       // 代理每次被點名，最多替你翻頁和點按幾次（合計）。0＝不限
  moveMs: 20000,     // 一位代理翻頁或點按後，幾毫秒內別人不能動同一頁（免得兩位搶著動）
  afterMs: 500,      // 點按之後，先等幾毫秒再看結果
  gapSec: 10,        // 背景讀連結時，每頁間隔幾秒（別讓網站以為在攻擊它）
  maxKB: 300,        // 一頁最多抓幾 KB 文字
  keep: 40,          // 每個房間留最近幾份抓下來的檔案
  pollMs: 2000,      // 隔多久看一次視窗換到哪一頁
  sameMs: 4000,      // 這段時間內被叫醒的代理，看的是同一份
  // 網址或按鈕有這些字（按鈕再加上 neverClick 的字），代理不會自己決定去按：你的訊息有叫它按，它才能按
  never: ["logout", "log-out", "signout", "sign-out", "delete", "remove", "unsubscribe", "checkout", "purchase", "payment", "登出", "刪除", "取消訂閱", "結帳", "付款"],
  neverClick: ["log out", "sign out", "buy", "pay now", "place order", "移除", "註銷", "購買", "訂購", "下單", "轉帳", "匯款", "送出訂單"],
};

// ---- 看圖小幫手 ----
// Hermes 的訂閱外掛只會傳文字，圖片會被丟掉。所以先用 agy 看圖，把看到的寫成文字再交給它。
// 每則帶圖的訊息會多花一次 agy 的額度，大約多等 20 秒。以後外掛能傳圖了，把 members 改成 [] 就關掉。
export const EYES = {
  members: ["hermes"],              // 誰需要幫忙看圖
  run: [`${LOCAL}/agy/bin/agy.exe`], // 看圖用的程式
  model: "gemini-4-neon-medium",    // 看圖用的模型
  timeoutSec: 120,                  // 最久看多久
  maxPictures: 4,                   // 一次最多看幾張
};

// ---- 位置與埠（只綁本機）----
export const HOST = "127.0.0.1";
export const HTTP_PORT = Number(process.env.AGENTS_CHAT_PORT ?? 18990); // 網頁＋MQTT over WebSocket
export const MQTT_PORT = Number(process.env.AGENTS_CHAT_MQTT_PORT ?? 1883); // MQTT TCP，只能看不能發
export const DATA_DIR = process.env.AGENTS_CHAT_DATA ?? local.DATA_DIR ?? `${ROOT}/data`;
export const WORKSPACE = process.env.AGENTS_CHAT_WS ?? local.WORKSPACE ?? `${ROOT}/workspace`;
export const CODEX_DIR = local.CODEX_DIR ?? `${WORKSPACE}-codex`; // codex 專用的小資料夾：它的信任只套用到這裡

// ---- 外部程式 ----
export const HC = `${LOCAL}/Programs/herdr-core/hc.exe`;
export const HERDR_APP = `${LOCAL}/Programs/herdr-app/herdr-app.exe`;
export const SPACE = "agents-chat"; // 橋接器和代理的終端，都放在 Herdr 視窗的這個 space
export const SPAWN_CHECK = local.SPAWN_CHECK ?? null; // 開代理前先跑的檢查腳本（退出碼 4、5＝等一下再開）；沒有就不檢查

// 轉檔用的程式：Office 檔→LibreOffice，影片和特殊圖檔→ffmpeg，壓縮檔→Windows 內建 tar
export const TOOLS = { soffice: "C:/Program Files/LibreOffice/program/soffice.com", ffmpeg: "ffmpeg", tar: "C:/Windows/System32/tar.exe" };

// ---- 成員 ----
// 要新增代理：複製下面這段，拿掉每行前面的 //，改好後放進 MEMBERS，再執行 chatroom restart
//   goose: {                       // 代號：小寫英文、數字、減號；@ 點名就用這個
//     label: "goose",              // 畫面上的名字
//     color: "#7a6a1f",            // 名字的顏色
//     icon: "goose",               // 圖示：web/src/icons/ 裡的檔名，不寫就用機器人
//     free: true,                  // 用免費模型就寫 true，不能進「機密」房間
//     cwd: "D:/my-project",         // 不寫就用群聊工作區；要用它已經信任的資料夾
//     run: ["goose-or", "session"], // 平常在終端機開它的指令，每個字分開寫
//   },
// 條件：要能在 Herdr 顯示「閒置／忙碌」狀態（agy、claude、codex、opencode、goose 都會；
//       不會的要先做包裝程式，範本是 tools/cline-herdr.mjs），而且要能自己讀檔、寫檔。
// label  畫面上的名字    color  名字的顏色    free  true＝免費模型，不能進「機密」房間
// icon   圖示，web/src/icons/ 裡的檔名（放新的 .svg 進去後要 npm run build）
// cwd    從哪個資料夾啟動：要用那個代理已經信任的資料夾，不然它會先跳出「是否信任」
// run    在 Herdr 開終端時執行的程式（終端會命名為 chat-<代號>）    args  其他啟動參數
// cli    哪一種程式：agy、claude、codex、opencode、cline 才有「換模型」選單；別種不寫，把模型直接寫在 run 裡
//        relay＝住在 WSL 容器裡的代理，由傳話程式 tools/relay.mjs 代為收發（容器名稱、逾時在 server/relay.mjs 開頭）
// model  平常用的模型。在網頁「後台」換過之後，以後台選的為準
const BASE = {
  agy: {
    label: "agy", color: "#2f7d5b", icon: "antigravity", free: false,
    cli: "agy", model: "gemini-4-neon-medium", run: [`${LOCAL}/agy/bin/agy.exe`],
  },
  claude: {
    label: "Claude", color: "#b4552d", icon: "claude", free: false,
    cli: "claude", model: "sonnet", run: [`${ROAMING}/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`],
    args: ["--permission-mode", "acceptEdits",
      "--strict-mcp-config", "--mcp-config", `${WORKSPACE}/empty-mcp.json`,
      "--allowedTools", "Read", "Write", "Edit", "Glob", "Grep"],
  },
  opencode: { label: "opencode", color: "#6a5acd", icon: "opencode", free: true, cli: "opencode", model: "", run: ["opencode"] },
  codex: {
    label: "Codex", color: "#1f6f9f", icon: "codex", free: false, cwd: CODEX_DIR,
    // --add-dir：小資料夾以外，只多開放「自己的發言區」和「工單區」可以寫
    cli: "codex", model: "", run: ["codex"],
    args: ["--no-daemon", "-c", "check_for_update_on_startup=false", "-s", "workspace-write",
      "--add-dir", `${WORKSPACE}/outbox/codex`, "--add-dir", `${WORKSPACE}/tasks`],
  },
  cline: {
    label: "cline", color: "#a13d74", icon: "cline", free: true,
    cli: "cline", model: "cline-free/nemotron-3.5-super-vl", run: ["node", `${ROOT}/tools/cline-herdr.mjs`],
    args: ["-i", "-P", "cline"],
  },
  // 這兩位住在 WSL 的 Docker 容器裡，第一次點名才會打開 WSL。模型在它們自己的設定裡改。
  // free: true 是因為：Hermes 經過第三方外掛，OpenClaw 主要模型失敗時會改用 NVIDIA 免費模型，所以都不進機密房間
  hermes: { label: "Hermes", color: "#b8407a", icon: "hermes", free: true, cli: "relay", run: ["node", `${ROOT}/tools/relay.mjs`, "hermes"] },
  openclaw: { label: "OpenClaw", color: "#c0392b", icon: "shrimp", free: true, cli: "relay", run: ["node", `${ROOT}/tools/relay.mjs`, "openclaw"] },
};
// config.local.mjs 可以只改某一位的幾個欄位、加新的代理，或寫 null 拿掉用不到的
export const MEMBERS = Object.fromEntries(Object.entries({ ...BASE, ...local.MEMBERS }).filter(([, m]) => m).map(([n, m]) => [n, { ...BASE[n], ...m }]));
