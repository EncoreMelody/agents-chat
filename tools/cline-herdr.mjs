// cline-herdr: run cline in a Herdr terminal and report its state (OSC 7501), so Herdr lists it as an agent.
//
// How: cline keeps a status for each session in ~/.cline/data/db/sessions.db. This wrapper owns the
// terminal, reads that one column (read-only, never the prompt or messages) and sends the report.
// Hooks are not used: cline runs sessions in a shared hub daemon, which ignores --hooks-dir of one run.
// Nothing in ~/.cline is changed.
// Usage: node cline-herdr.mjs [cline arguments]   (no arguments: -i)

import { spawn, execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

// ===== settings you can change =====
const APP = "cline"; // the key in ~/.config/herdr-app/programs.json
const POLL_MS = 500;
const DEFAULT_ARGS = ["-i"];
const CLINE = join(process.env.APPDATA ?? "", "npm", "node_modules", "cline", "bin", "cline");
const DB = join(homedir(), ".cline", "data", "db", "sessions.db");
// cline session status -> the state Herdr shows ("idle" after "running" becomes "done")
const STATES = { running: "working", idle: "idle", completed: "done", failed: "error", cancelled: "idle" };
// ===================================

const inHerdr = Boolean(process.env.HC_TERMINAL_ID);
let shown = "";
const report = (state) => {
  if (!inHerdr || state === shown) return;
  shown = state;
  process.stdout.write(`\x1b]7501;state=${state}:app=${APP}\x1b\\`);
};

const args = process.argv.slice(2);
const child = spawn(process.execPath, [CLINE, ...(args.length ? args : DEFAULT_ARGS)], { stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) process.on(sig, () => {});
report("idle");

// The session row has the pid of cline.exe, which is the child of our child.
let clinePid = null;
let tries = 0;
function findPid() {
  if (clinePid || tries++ > 15) return;
  execFile("powershell.exe", ["-NoProfile", "-Command",
    `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${child.pid} AND Name='cline.exe'").ProcessId`],
  { windowsHide: true }, (_e, out) => {
    const pid = parseInt(String(out).trim(), 10);
    if (pid) clinePid = pid; else setTimeout(findPid, 1000);
  });
}

let timer = null;
let query = null;
if (inHerdr) {
  setTimeout(findPid, 1500);
  // node:sqlite prints an "experimental" warning into the TUI: silence only that one.
  const warn = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w)) ? undefined : warn.call(process, w, ...rest));
  const { DatabaseSync } = await import("node:sqlite");
  timer = setInterval(() => {
    if (!clinePid) return;
    try {
      query ??= new DatabaseSync(DB, { readOnly: true }).prepare(
        "select status from sessions where pid = ? and is_subagent = 0 order by started_at desc limit 1");
      const row = query.get(clinePid);
      if (!row) return;
      let state = STATES[row.status] ?? "idle";
      if (state === "idle" && (shown === "working" || shown === "done")) state = "done";
      report(state);
    } catch {
      query = null; // busy or replaced: open it again next time
    }
  }, POLL_MS);
}

child.on("error", (e) => { console.error(`cline-herdr: ${e.message}`); finish(1); });
child.on("exit", (code) => finish(code ?? 1));

function finish(code) {
  if (timer) clearInterval(timer);
  report("clear");
  process.exit(code);
}
