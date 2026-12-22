// The Herdr terminal of a chat member that lives in a container:  node tools/relay.mjs hermes|openclaw [name of the conversation]
// It waits for the line the bridge types, and tells Herdr whether it is working (OSC 7501), like cline-herdr.mjs.
// WSL is not started before the first question. Anything else typed here is asked as a normal question.
import { createInterface } from "node:readline";
import { join } from "node:path";
import { DATA_DIR, EYES, FILES, LENGTHS, MEMBERS, PREVIEW_ROOTS, WORKSPACE } from "../config.mjs";
import { Files } from "../server/files.mjs";
import { Prompts } from "../server/prompts.mjs";
import { KINDS, Relay, plain } from "../server/relay.mjs";

const me = process.argv[2];
if (!Object.hasOwn(KINDS, me ?? "")) { console.error(`usage: node tools/relay.mjs ${Object.keys(KINDS).join("|")}`); process.exit(2); }
const label = MEMBERS[me]?.label ?? me;

const report = (state) => { if (process.env.HC_TERMINAL_ID) process.stdout.write(`\x1b]7501;state=${state}:app=${me}\x1b\\`); };
const time = () => new Date().toTimeString().slice(0, 5);
const say = (s) => console.log(`${time()} ${plain(s)}`);

const relay = new Relay({
  me, say, session: process.argv[3], workspace: WORKSPACE, eyes: EYES.members.includes(me) ? EYES : null,
  files: new Files({ dir: join(WORKSPACE, "files"), roots: [WORKSPACE, ...PREVIEW_ROOTS], limits: FILES }),
  prompts: () => new Prompts({ path: join(DATA_DIR, "prompts.json"), root: join(import.meta.dirname, ".."), lengths: LENGTHS }),
});

const lines = [];
let busy = false;
async function next() {
  if (busy) return;
  busy = true;
  while (lines.length) {
    const line = lines.shift();
    const wake = relay.parse(line);
    report("working");
    try {
      say(wake ? "收到群聊的訊息，正在問…" : "正在問…");
      let answer;
      if (wake) answer = await relay.wake(wake);
      else { await relay.ready(); answer = await relay.question(line); }
      say(answer);
      if (relay.model) console.log(`model: ${relay.model}`);
      report("done");
    } catch (e) {
      say(`沒有成功：${e.message}`);
      report("error");
    }
  }
  busy = false;
}

console.log(`${label}（${me}）的傳話程式。等群聊點名，也可以直接在這裡打字問。`);
console.log("第一次問的時候才會打開 WSL，會比較久。按 Ctrl+C 離開。");
const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "" });
rl.on("line", (l) => { const s = plain(l).trim(); if (s) { lines.push(s); next(); } });
const leave = () => { report("clear"); process.exit(0); };
rl.on("SIGINT", leave);
rl.on("close", leave);
for (const s of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) process.on(s, leave);
report("idle");
