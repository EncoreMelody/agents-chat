// Copy this file to config.local.mjs. Every line is optional; what you leave out comes from config.mjs.
// 複製成 config.local.mjs 再改；每一行都可以不寫，沒寫的就用 config.mjs 的。改完執行 .\agents-chat.ps1 restart

// Folders whose files may be opened in the preview panel / 哪些資料夾裡的檔案可以預覽
// export const PREVIEW_ROOTS = ["D:/projects", "C:/Users/me/Desktop"];

// Where the conversations are kept, and where the agents read and write / 對話紀錄和代理工作區放哪裡
// export const DATA_DIR = "D:/agents-chat-data";
// export const WORKSPACE = "D:/agents-chat-workspace";

// Members: change single fields, add an agent, or remove one with null
// 成員：只寫要改的欄位；可以加新的代理；寫 null 就是不要那一位
export const MEMBERS = {
  // claude: { model: "opus" },
  // agy: { cwd: "D:/projects" }, // a folder it already trusts / 它已經信任的資料夾
  // goose: { label: "goose", color: "#7a6a1f", icon: "goose", free: false, run: ["goose", "session"] },
  hermes: null,
  openclaw: null,
};
