// Carries the chat to an agent that lives in a Docker container inside WSL and cannot see this PC's folders.
// One wake-up: read the inbox file -> copy the attachments in -> ask -> copy what it made out -> write the outbox file.
// tools/relay.mjs runs this in a Herdr terminal; nothing in the containers' own settings is changed.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isPicture, look } from "./eyes.mjs";
import { parsePost } from "./outbox.mjs";

// ===== settings you can change =====
export const TIMES = {
  readyMs: 180000,  // WSL and the container may still be starting: wait this long (OpenClaw took about 100 s from cold)
  answerSec: 780,   // longest answer; keep it below LIMITS.turnTimeoutMs in config.mjs (15 minutes)
  tries: 3,         // Hermes only: how often to try when its gateway does not take the connection
  againMs: 4000,    // and the pause in between
};
export const SESSION = "agents-chat"; // the first conversation inside Hermes and OpenClaw; "換新對話" uses this name with the time behind it
const MAX_COPY_MB = 50;
const MAX_ANSWER = 18000; // characters
export const KINDS = {
  hermes: {
    container: "hermes", user: "1000", dir: "/opt/data/agents-chat", // Hermes only writes below /opt/data (HERMES_WRITE_SAFE_ROOT)
    ask: (sec, session) => ["timeout", String(sec), "hermes", "chat", "-Q", "--format", "stream-json", "--continue", session, "--create-if-missing", "--query-file", "-"],
    // One event per line; the last "result" has the answer without the file changes it prints for people.
    read: (out) => {
      const r = out.split("\n").filter((l) => l.startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return {}; } }).findLast((e) => e.type === "result");
      if (!r || r.error) throw new Error(r?.error ?? "看不懂它的輸出");
      return { text: r.text };
    },
    model: ["hermes", "config", "get", "model.default"],
    // After hours without a question its gateway can need longer to wake up than the 10 seconds "hermes chat" waits.
    // This error comes before the question was sent, so asking again asks only once.
    asleep: /^Gateway connection (failed|timed out);/,
  },
  openclaw: {
    container: "openclaw-openclaw-gateway-1", user: "node", dir: "/home/node/.openclaw/workspace/agents-chat",
    ask: (sec, session) => ["timeout", String(sec + 15), "node", "dist/index.js", "agent", "--session-key", `agent:main:${session}`, "--timeout", String(sec), "--json", "--message-file", "-"],
    read: (out) => {
      const j = JSON.parse(out.slice(out.indexOf("{")));
      return { text: (j.result?.payloads ?? []).map((p) => p.text).filter(Boolean).join("\n\n"), model: j.result?.meta?.agentMeta?.model };
    },
  },
};
// ===================================

const slash = (p) => p.replaceAll("\\", "/");
// Control characters could fake a state report in the terminal, so they never get through.
export const plain = (s) => String(s).replaceAll("\r\n", "\n").replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
const cleanName = (rel) => rel.split("/").map((s) => s.replace(/[<>:"|?*,[\]\\\u0000-\u001f]/g, "_").replace(/[. ]+$/, "") || "_").join("/");

// docker inside WSL. Text goes through stdin, never through the command line.
export function docker(args, { input, timeoutMs = 60000, signal } = {}) {
  return new Promise((ok, bad) => {
    const p = spawn("wsl.exe", ["-e", "docker", ...args], { windowsHide: true, signal });
    const out = [], err = [];
    const t = setTimeout(() => { p.kill(); bad(new Error("等太久沒有回應")); }, timeoutMs);
    p.stdout.on("data", (b) => out.push(b));
    p.stderr.on("data", (b) => err.push(b));
    p.stdin.on("error", () => {});
    p.on("error", (e) => { clearTimeout(t); bad(e); });
    p.on("close", (code) => {
      clearTimeout(t);
      if (code === 0) return ok(Buffer.concat(out));
      const why = plain(Buffer.concat([...err, ...out]).toString("utf8")).trim().split("\n").at(-1)?.slice(-300) ?? "";
      bad(Object.assign(new Error(why || `退出碼 ${code}`), { code, out: Buffer.concat(out).toString("utf8") }));
    });
    p.stdin.end(input);
  });
}

export class Relay {
  /** files: server/files.mjs, decides which files of this PC may be copied.  prompts: () => Prompts, read again each time.
   *  eyes: EYES in config.mjs when this member needs its pictures described, otherwise null. */
  constructor({ me, session = SESSION, kind = KINDS[me], workspace, files, prompts, eyes = null, see = look, run = docker, times = TIMES, say = () => {} }) {
    if (!/^[\w-]{1,60}$/.test(session)) throw new Error("對話名稱的格式不對");
    Object.assign(this, { me, session, kind, files, prompts, eyes, see, run, times, say, workspace: slash(resolve(workspace)), told: null, model: null, pictures: [] });
  }

  exec(argv, options) { return this.run(["exec", ...(options?.input !== undefined ? ["-i"] : []), "-u", this.kind.user, this.kind.container, ...argv], options); }

  // The first "docker" call also starts WSL when it is off.
  async ready() {
    const end = Date.now() + this.times.readyMs;
    for (let first = true; ; first = false) {
      let state = "";
      try { state = String(await this.run(["inspect", "-f", "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}", this.kind.container])).trim(); } catch (e) { state = `inspect: ${e.message}`; }
      if (state === "running" || state === "running healthy") return;
      if (Date.now() > end) throw new Error(`容器 ${this.kind.container} 沒有準備好（${state}）`);
      if (first) this.say("WSL 或容器還在啟動，等一下…");
      await new Promise((r) => setTimeout(r, Math.min(3000, this.times.readyMs / 10)));
    }
  }

  async question(text, sec = this.times.answerSec) {
    const end = Date.now() + sec * 1000;
    for (let n = 1; ; n++) {
      try { return await this.ask(text, Math.max(30, Math.round((end - Date.now()) / 1000))); } catch (e) {
        if (!this.kind.asleep?.test(e.message)) throw e;
        if (n >= (this.times.tries ?? 1)) throw new Error(`試了 ${n} 次都連不上它的後台（${e.message}）`);
        this.say("它的後台還沒醒來，等一下再問一次…");
        await new Promise((r) => setTimeout(r, this.times.againMs));
      }
    }
  }
  async ask(text, sec) {
    const out = String(await this.exec(this.kind.ask(sec, this.session), { input: text, timeoutMs: (sec + 30) * 1000 }).catch((e) => {
      if (e.code === 124) throw new Error(`想了超過 ${Math.round(this.times.answerSec / 60)} 分鐘，已停止`);
      if (e.out?.trim()) this.kind.read(e.out); // its own words say more than the exit code
      throw e;
    }));
    const a = this.kind.read(out);
    const answer = plain(a.text).trim();
    if (!answer) throw new Error("它沒有回答任何字");
    if (a.model) this.model = plain(a.model);
    else if (this.kind.model) this.model = plain(await this.exec(this.kind.model, { timeoutMs: 30000 }).catch(() => "")).trim().split("\n").at(-1) || this.model;
    return answer;
  }

  /** What the helper sees in the pictures; never fails, because the agent should still answer the words. */
  async describe(pictures, question) {
    this.say(`請小幫手看 ${pictures.length} 張圖…`);
    try {
      return plain(await this.see({ settings: this.eyes, dir: `${this.workspace}/eyes/${this.me}`, pictures,
        ask: (files) => this.prompts().fill("look", { files, question: question.slice(-2000) }) }));
    } catch (e) {
      this.say(`圖沒有看成：${e.message}`);
      return `(The helper could not look at the pictures: ${plain(e.message).slice(0, 300)}. Tell the owner that you could not see them.)`;
    }
  }

  /** The line the bridge types. Only this member's own inbox and outbox count. */
  parse(line) {
    const at = (box) => {
      const p = new RegExp(`\\S*/${box}/${this.me}/([\\w-]+\\.md)`).exec(slash(line));
      return p && p[0].toLowerCase() === `${this.workspace}/${box}/${this.me}/${p[1]}`.toLowerCase() ? p[0] : null;
    };
    const inbox = at("inbox"), reply = at("outbox");
    return inbox && reply && basename(inbox) === basename(reply) ? { inbox, reply } : null;
  }

  async wake({ inbox, reply }) {
    const text = readFileSync(inbox, "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
    const [, room, target] = /^---\nroom: (\S+)\nto: \[\]\nreply_to: (\S+)\n---$/m.exec(text) ?? [];
    if (!room) throw new Error("看不懂這份訊息檔（少了檔頭）");
    const post = (to, body, files = []) => {
      const list = files.length ? `files: [${files.join(", ")}]\n` : "";
      writeFileSync(reply, `---\nroom: ${room}\nto: [${to.join(", ")}]\nreply_to: ${target}\n${list}---\n${body}\n`);
    };
    try {
      const { to, body, files } = await this.talk(text, basename(reply, ".md"));
      post(to, body, files);
      return body;
    } catch (e) {
      const why = e.message.replace(/[A-Za-z0-9_-]{32,}/g, "…");
      post([], `（傳話程式）這次沒有得到回答：${why}`);
      throw new Error(why);
    }
  }

  async talk(text, wakeId) {
    await this.ready();
    const end = Date.now() + this.times.answerSec * 1000; // looking and answering share the time
    const left = () => Math.max(30, Math.round((end - Date.now()) / 1000));
    const { dir } = this.kind;
    const box = { in: `${dir}/in`, out: `${dir}/out` };
    await this.exec(["sh", "-c", 'rm -rf "$1" "$2" && mkdir -p "$1" "$2"', "sh", box.in, box.out]);

    // [path on this PC, path in the container]: used for the question, and backwards for the answer
    const pairs = [];
    const there = (s) => pairs.reduce((t, [pc, c]) => t.replaceAll(pc, c), s);
    const here = (s) => pairs.reduce((t, [pc, c]) => t.replaceAll(`file://${c}`, c).replaceAll(c, pc), s);
    const used = new Set(["TASK.md"]);
    const fresh = []; // pictures that came with these messages
    const put = (path, input) => this.exec(["sh", "-c", 'cat > "$1"', "sh", path], { input });
    const attachments = async (s) => {
      for (const [, list] of s.matchAll(/^Files with this message[^\n]*:\n((?:- .+(?:\n|$))+)/gm)) {
        for (const [, path] of list.matchAll(/^- (.+) \([a-z]+, \d+ KB\)$/gm)) {
          if (pairs.some(([pc]) => pc === path)) continue;
          try {
            const { file, size } = this.files.check(path); // the text may be forged, so the page's own rules decide
            if (size > MAX_COPY_MB << 20) throw new Error(`超過 ${MAX_COPY_MB} MB`);
            let name = cleanName(basename(path));
            for (let i = 2; used.has(name); i++) name = `${i}-${cleanName(basename(path))}`;
            used.add(name);
            await put(`${box.in}/${name}`, readFileSync(file));
            pairs.push([path, `${box.in}/${name}`]);
            if (this.eyes && isPicture(file)) fresh.push(file);
          } catch (e) { this.say(`附件沒有送進去：${path}（${e.message}）`); }
        }
      }
    };

    // A work order: only in a message from the owner that is addressed to this member
    const order = [...text.matchAll(/^<message id="[^"]*" from="owner"[^>]* ADDRESSED TO YOU>\n([\s\S]*?)^<\/message>/gm)].map((m) => m[1]).join("\n");
    const id = [...order.matchAll(/\/tasks\/(t-[a-z0-9]+-[a-f0-9]+)\/TASK\.md/g)].at(-1)?.[1];
    const folder = id && `${this.workspace}/tasks/${id}`;
    let task = null;
    if (folder) try { task = readFileSync(join(folder, "TASK.md"), "utf8").replace(/^\uFEFF/, ""); } catch { /* cancelled */ }

    await attachments(task ? `${text}\n${task.replaceAll("\r\n", "\n")}` : text);
    const dest = task ? folder : `${this.workspace}/files/${this.me}/${wakeId}`;
    if (task) pairs.push([`${folder}/TASK.md`, `${box.in}/TASK.md`]);
    pairs.push([dest, box.out]);
    if (task) await put(`${box.in}/TASK.md`, there(task));

    const prompts = this.prompts();
    const mark = prompts.rulesMark();
    const rules = this.told === mark ? "(The chat rules are the ones you got earlier in this conversation.)" : `<chat-rules>\n${prompts.rules()}\n</chat-rules>`;
    let seen = "";
    if (fresh.length) {
      this.pictures = fresh.slice(-this.eyes.maxPictures); // the newest; kept for questions that come later
      const more = fresh.length - this.pictures.length;
      seen = `\n\n${prompts.fill("pictures", { seen: await this.describe(this.pictures, order || text) + (more ? `\n(${more} older pictures were not looked at.)` : "") })}`;
    }
    let answer = await this.question(prompts.fill("relay", { me: this.me, in: box.in, out: box.out, rules, inbox: there(text) + seen }), left());
    this.told = mark;
    const again = this.eyes && /^LOOK:[ \t]*(\S[^\n]*)$/.exec(answer)?.[1];
    if (again) {
      const found = this.pictures.length ? await this.describe(this.pictures, again) : "(There is no picture to look at any more. Ask the owner to send it again.)";
      answer = await this.question(`The second look at the pictures, for "${again}":\n\n${found}\n\nNow write your chat message. There is no third look.`, left());
    }

    const files = await this.collect(box.out, dest, here, Boolean(task));
    const said = parsePost(answer.replace(/^TO:[ \t]*(.*)(?:\n|$)/i, (_, names) => `---\nto: ${names}\n---\n`));
    let body = here(said.body);
    if (body.length > MAX_ANSWER) body = `${body.slice(0, MAX_ANSWER)}\n\n（太長，後面省略）`;
    return { to: said.to.filter((n) => /^[a-z][a-z0-9-]*$/.test(n) && n !== this.me), body: body || "（只附了檔案）", files };
  }

  // "-type f" leaves links out, so a link to a secret file inside the container is never followed.
  async collect(out, dest, here, isTask) {
    const found = String(await this.exec(["find", out, "-type", "f", "-size", `-${MAX_COPY_MB}M`, "-printf", "%P\\n"])).split("\n").filter(Boolean).slice(0, 50);
    const made = [];
    // The bridge takes a task as finished when RESULT.md is there, so that one comes last.
    for (const rel of found.sort((a, b) => (a === "RESULT.md") - (b === "RESULT.md"))) {
      const path = `${dest}/${cleanName(rel)}`;
      if (isTask && /^TASK\.md$/i.test(cleanName(rel))) continue;
      try {
        let data = await this.exec(["cat", `${out}/${rel}`]);
        if (/\.(md|txt)$/i.test(rel)) data = here(data.toString("utf8"));
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, data);
        try { this.files.check(path); } catch (e) { rmSync(path); throw e; }
        made.push(path);
      } catch (e) { this.say(`檔案沒有帶出來：${rel}（${e.message}）`); }
    }
    return isTask ? [] : made.slice(0, 10); // the files of a task are shown with its result
  }
}
