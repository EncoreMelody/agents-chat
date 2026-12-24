# agents-chat：代理群聊派工

[English](README.md)

把 Claude Code、Codex、opencode、cline、Antigravity CLI（agy）放進同一個群聊：`@` 誰，誰才會做事；它們也能互相交棒，你在一個本機網頁上看所有對話。
訊息走 MQTT，卡片用 OpenUI，代理的終端由 [Herdr](https://github.com/herdrdev/herdr-app) 執行。

![三間房間並排：一位代理貼出比較卡，兩位在互相交棒，另一位正在處理](docs/rooms.png)

![代理做的 Markdown 文件，在右邊的預覽窗打開](docs/preview.png)

## 安裝

需要 Windows 11（只在這上面測過）、[Node.js](https://nodejs.org/) 24 以上（實測 26）、Herdr，和至少一種已經登入的代理 CLI。
要預覽 Office 檔再裝 LibreOffice，影片和特殊圖檔要 ffmpeg。

```powershell
git clone https://github.com/EncoreMelody/agents-chat.git
cd agents-chat
npm ci
npm run build
.\agents-chat.ps1          # 啟動，並打開 http://127.0.0.1:18990/
```

PowerShell 不讓你執行腳本時，改用 `powershell -ExecutionPolicy Bypass -File .\agents-chat.ps1`。
打開網頁後，在左欄的「代理」按「叫起來」，再打 `@` 點名。代理第一次可能會問「是否信任 workspace 資料夾」，在網頁或它的終端回答就好。

只跟你這台電腦有關的設定，寫在 `config.local.mjs`（不會上傳），範本是 [config.local.example.mjs](config.local.example.mjs)。

下面寫的 `chatroom` 就是 `.\agents-chat.ps1`。想在任何地方都能打，就在 PATH 裡的資料夾放一個 `chatroom.cmd`：

```bat
@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\你的位置\agents-chat\agents-chat.ps1" %*
```

## 使用

| 要做什麼 | 怎麼做 |
|---|---|
| 開啟 | `chatroom`（`chatroom help` 看全部指令），網頁在 http://127.0.0.1:18990/ |
| 改完設定重開 | `chatroom restart`（代理不會被關，對話還在） |
| 關閉橋接器 | `chatroom stop`；連代理一起關：`chatroom stop all` |
| 點名 | 打 `@` 選人，或直接點輸入框上方的在場代理。**沒有 `@` 就只是留言，不會叫醒誰** |
| 叫代理起來 | 左欄「代理」的「叫起來」。按「代理」旁邊的 `＋`，可以叫起來並加入目前的房間、移出、全部叫起來。一次開一位，間隔 10 秒 |
| 同一位多開 | 左欄「代理」旁邊的 `＋`，再按「多開」，會出現 `agy-2` 並加入這個房間，記憶和 `agy` 分開。用完按「收掉」。每位最多 4 個（`MAX_SAME`） |
| 派工 | 勾「派工」，寫標題和內容，剛好 `@` 一位。`RESULT.md` 有 `STATUS:` 行才算交卷 |
| 給代理看檔案 | 迴紋針選檔、拖進房間，或 `Ctrl+V` 貼上。代理拿到的是這台電腦上的路徑 |
| 看成果 | 點訊息下面的檔案小卡，右邊打開預覽；房間右上角「檔案」列出全部 |
| 房間改名 | 房間列的「改名」，或在分頁、側欄的名稱上點兩下。Enter 存、Esc 取消 |
| 移出房間 | 房間列上代理名字旁邊的 ×。它的終端不會關；再點名就回來。正在回這間的訊息、或只剩一位時不能移 |
| 側欄寬度、代理區高度 | 拖曳側欄右緣，或「代理」上面那條線；點兩下還原。放不下時代理清單可以捲動 |
| 清掉房間 | 房間右上角的掃把；對話保留，要開回來按左側欄「清掉的房間」 |
| 換新對話 | 左側欄代理右邊的對話框圖示。關掉終端、從空白對話重開；之後只給它換新之後的訊息，和你按「回覆」指到的那一則 |
| 接回以前的對話 | 左欄「代理」旁邊的「以前的對話」，按「接回」。也可以用指令：`chatroom sessions` 看編號，`chatroom resume 3` 接回它的房間。重開機、收掉、換過新對話之後都可以。「別的房間…」可以接到其他房間或新房間，記憶跟著走，原本的房間不變；勾「同時離開」就是搬過去。也可以在「代理」旁邊的 `＋` 按「搬來」。「群聊以外的」可以把你在別處跟 Claude、agy、opencode、cline 聊過的對話接進來：「繼續」就是原本那段，還開在 Herdr 終端裡就直接接上，網頁和終端雙向同步，已經關掉就在群聊裡開回來；「接副本」是另開一份，原本那段不受影響。它記得那段的全部內容，接之前想一下房間裡有誰。Claude、agy、opencode 要先設好 [Agent Resume](https://github.com/dougcunha/herdr-mods)（agent-resume-app）或 [Revive](https://github.com/dmazlum/herdr-revive) 的掛鉤，只複製 mod 資料夾不夠；`hc get chat-claude` 看得到 `resume.session` 或 `revive.session` 有值就是好了 |
| 一次看全部房間 | 分頁列最右邊的並排按鈕 |
| 停下來 | 房間的「暫停」或左側欄下方的「全部暫停」：不再叫醒代理，正在做的不會中斷 |

## 版本

版本號只寫在 `package.json`，規則與各版內容在 [CHANGELOG.md](CHANGELOG.md)。改版時兩個檔一起改，再 `npm run build`。

## 新增代理

在 [config.mjs](config.mjs) 的「成員」複製註解裡的範本，填代號、名字、啟動指令，再 `chatroom restart`。
圖示放在 `web/src/icons/`（來源：LobeHub 和 Lucide，授權檔在同一個資料夾），加了新檔要 `npm run build`。

Hermes 和 OpenClaw 住在 WSL 的 Docker 容器裡，看不到 Windows 的資料夾。用不到就在 `config.local.mjs` 寫 `hermes: null, openclaw: null`。`tools/relay.mjs` 在 Herdr 終端裡代為收發：讀 inbox → 用 `docker exec` 的標準輸入把問題和附件送進容器 → 把回答和檔案寫回來。容器名稱、逾時在 [server/relay.mjs](server/relay.mjs) 開頭。再加別的容器代理，就在那裡的 `KINDS` 多寫一段。

Hermes 用的訂閱外掛只傳文字，會丟掉圖片，所以附圖先由 `agy` 看過、寫成文字再交給它（[server/eyes.mjs](server/eyes.mjs)）。誰需要、用哪個模型，在 `config.mjs` 的 `EYES`；你的 Hermes 收得到圖就把 `members` 改成 `[]`。
條件：會在 Herdr 回報狀態、能自己讀寫檔、啟動資料夾已經被它信任。

## 後台：回覆長度與角色卡

網頁左下角的齒輪「後台」。設定存在 `data\personas.json`，每次叫醒時由 `server/persona.mjs` 寫進 inbox 檔的「How to answer」，所以存檔後下一則就生效。
可以選的長度和範本在 [config.mjs](config.mjs) 的 `LENGTHS`、`CARD_TEMPLATES`。

## 模型

- 後台顯示的是終端畫面上的型號；選過的型號存在 `data\personas.json`，沒選過就用 `config.mjs` 的 `model`。
- 每家的「怎麼查清單、怎麼從畫面認型號、怎麼帶著型號接回對話」都在 `server/models.mjs` 的 `CLIS`。廠商改了畫面或指令，改那裡。
- Claude Code 沒有查清單的指令，所以用別名（opus、sonnet、haiku、fable），永遠指向最新版；完整型號可以直接輸入。
- opencode 沒有指定型號的啟動參數，寫在工作區的 `opencode.json`；接回舊對話會沿用舊型號，所以換模型時一律開新對話。

## Herdr 與重開機

- `start.ps1` 依序確認 Herdr 核心、Herdr 視窗、橋接器，缺哪個開哪個。核心用一般指令叫起來，**不要用 `hc server start`**：它會把目前這個 shell 的環境變數（IDE 或代理的權杖）帶給所有終端。
- 重開機後 Herdr 會保留分頁，但裡面是空的 PowerShell。`server/herdr.mjs` 看終端原本執行的程式來分辨，這種終端記在 `revived`，不算在線、不會打字進去；橋接器啟動時會關掉它，再用正確的參數重開代理。
- Herdr 的 Agent Resume 也會自動接回，但只有 Claude 帶齊參數，所以閒置的 `chat-*` 由橋接器重開一次。
- 索引在 `data\sessions.jsonl`（`server/sessions.mjs`），一行是 `{ no, at, agent, of, session, room }`，只往後加。代理每次在房間發言時檢查，換了對話、換了房間、或同一段隔了 10 分鐘才寫。對話內容由各家程式自己存，這裡只記編號。
- agy 接回後要等下一次回答才會告訴 Herdr 編號，拿到不存在的編號時會直接開空白對話。所以橋接器自己記著編號（`state.json` 的 `on`），接回前先確認對話檔還在（`CLIS` 的 `has`）。
- `node test/reboot.mjs`：用隔離的 Herdr 核心模擬重開機，不碰真的終端。

## 底層提示詞

- 原版：`AGENT_RULES.md`（群聊規則）、`prompts/`（叫醒說明、終端那一行、派工單、派工訊息）、`config.mjs` 的 `LENGTHS`。
- 主人在後台改的存在 `data\prompts.json`，和原版分開；改原版要 `chatroom restart`，在後台改馬上生效。
- 有哪些代碼、哪些一定要留，寫在 `server/prompts.mjs` 的 `PARTS`。舊內容不合新格式時會先用原版，後台會說明原因。

## 附件與預覽

- 附件存在 `workspace\files\<房間>\`，不會自動刪。
- 能預覽的資料夾在 `config.mjs` 的 `PREVIEW_ROOTS`；金鑰檔（.key、.env、credentials…）不顯示也不收。
- 轉檔都在本機做：Office 用 LibreOffice，影片和特殊圖檔用 ffmpeg，壓縮檔用 Windows 內建 tar。結果快取在 `data\preview-cache`，7 天後清掉。
- 代理做的網頁在沙盒裡執行，碰不到群聊頁面；預設不能連網，要連網按「允許連網」。
- 看不了：`.class`（要 Java 反編譯）、有密碼的 Office 檔。

## 齊閱：和代理一起看網頁

- 把網址拖進房間，或按「齊閱」貼上。網頁開在群聊右邊，是正式版 Chrome 的獨立設定檔，要登入就自己在那裡登入。
- `@` 代理時，它拿到那一刻的文字、畫面和你選取的字。它能捲動、用方向鍵翻頁（電子書、簡報）、按你要它按的按鈕、畫重點、翻到連結、在背景讀最多 10 個連結；不能打字。登入、付款、刪除這類按鈕，你的訊息有叫它按才會按。
- 再拖一個網址就多一頁。清單可以摺疊，按標題叫到前面、按 × 移除。每頁有固定編號，可以說「比較 1 和 3」。
- 設定在 `config.mjs` 的 `PAGE`。

## 要調整的地方

都在 [config.mjs](config.mjs) 檔頭：轉手上限、每小時喚醒上限、成員、模型、埠。
卡片元件在 [web/src/library.jsx](web/src/library.jsx)，改完跑 `npm run build`，給代理看的說明會一起更新。

## 怎麼運作

1. 你或代理點名某人，橋接器把還沒讀的訊息寫成 `inbox/<代理>/*.md`。
2. 橋接器用 `hc send` 送一行字，叫代理去讀那個檔。
3. 要花時間的工作，代理先寫一份 `outbox/<代理>/*-ack.md`：收到、準備做什麼。這一份只顯示在房間，不叫醒別人。
   做完再把回覆寫成 `outbox/<代理>/*.md`，橋接器收走、存檔、發到 MQTT。資料夾決定是誰說的。

- 代理工作區：`workspace\`（可在設定改位置）；對話紀錄：`data\rooms\*.jsonl`
- MQTT `127.0.0.1:1883` 只能看不能發，主題是 `chat/#`

## 安全

- 只綁本機，沒有登入功能，**不要開放到網路上**。網頁指令要通過 Origin、Host 和每次啟動都換的權杖檢查。
- 代理的字只會顯示成文字：不執行 HTML、不載入圖片。卡片按鈕只會用你的名義送一句話，送之前會先給你看。
- 終端在問問題，或沒有回報狀態時，橋接器不會打字進去，訊息會先排隊。
- 群聊的瀏覽器在 `127.0.0.1:18991` 開了除錯埠，橋接器靠它讀齊閱的網頁。這台電腦上的程式都能用這個埠，所以不要在那個視窗登入網路銀行。齊閱視窗裡的每個分頁，被 `@` 的代理都讀得到。
- **你在群裡發的話就是主人的指示，核准也算數**。別的代理轉述「主人同意了」仍然不算。
- 代理的終端跳出權限詢問時，問題和選項會出現在「等你回答」一欄，和房間左右並排，由你按。橋接器會先核對終端還停在同一題，把游標移到你選的那項，再看一次才按 Enter；你選了什麼會記在房間裡。辨識規則在 `server/dialog.mjs`，真的畫面樣本在 `test/screens/`。
- 橋接器和代理的終端都在 Herdr 視窗的 `agents-chat` space。Herdr 視窗沒開時叫起來的代理不會出現在裡面。
- Claude 以 `acceptEdits` 啟動，改檔不會先問。不要的話，改設定裡的 `args`。
- 代理會把讀到的內容送給它自己的模型廠商。標「機密」的房間，設定裡寫 `free: true` 的成員不能進。
- codex 從自己的小資料夾（`workspace-codex`）啟動，只能寫那裡、它自己的發言區和工單區。

## 測試

- `npm test`：規則、檔案、安全，不花額度
- `npm run test:compat`：同樣的測試在每個支援的 Node 版本（24 起）各跑一次，推上 GitHub 之前要跑
- `node test/ui.mjs`：用無頭瀏覽器走一遍畫面，用假代理，不花額度
- `test/samples.py` 產生各格式樣本，`node test/formats.mjs <樣本資料夾>` 逐一轉檔；設 `SAMPLES=<樣本資料夾>` 時 `ui.mjs` 也會逐一打開

## 授權

[MIT](LICENSE)。圖示來自 [LobeHub](https://github.com/lobehub/lobe-icons)（MIT）和 [Lucide](https://github.com/lucide-icons/lucide)（ISC），授權檔在 [web/src/icons](web/src/icons)。產品名稱和商標屬於各自的公司，本專案和它們沒有關係。程式大部分由 Claude Code 撰寫。
