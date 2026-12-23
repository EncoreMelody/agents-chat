// A copy of an agy conversation, asked for through its Agent Client Protocol: JSON lines on stdin and stdout.
// No terminal opens, no model is asked, and the original is not written to.
import { spawn } from "node:child_process";

export function forkSession({ run: [cmd, ...args], id, cwd, dirs = [], waitMs = 40000 }) {
  return new Promise((ok, bad) => {
    const p = spawn(cmd, args, { cwd, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    let rest = "", over = false;
    const end = (e, v) => {
      if (over) return;
      over = true; clearTimeout(timer);
      const done = () => (e ? bad(e) : ok(v));
      if (p.pid === undefined || p.exitCode !== null) return done();
      const late = setTimeout(done, 3000); // it should be gone before we go on, but nobody waits forever
      p.once("exit", () => { clearTimeout(late); done(); });
      p.kill();
    };
    const timer = setTimeout(() => end(new Error("等太久沒有回應")), waitMs);
    const ask = (n, method, params) => p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
    p.on("error", (e) => end(e));
    p.on("close", () => end(new Error("程式自己結束了")));
    p.stdin.on("error", () => {});
    p.stdout.setEncoding("utf8").on("data", (d) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop();
      for (const l of lines) {
        let m;
        try { m = JSON.parse(l); } catch { continue; }
        if (m.method || (m.id !== 1 && m.id !== 2)) continue; // its own questions and news
        if (m.error) return end(new Error(String(m.error.message ?? "不明原因").slice(0, 200)));
        if (m.id === 1) ask(2, "session/fork", { sessionId: id, cwd, mcpServers: [], ...(dirs.length && { additionalDirectories: dirs }) });
        else return typeof m.result?.sessionId === "string" ? end(null, m.result.sessionId) : end(new Error("沒有給副本的編號"));
      }
    });
    ask(1, "initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "agents-chat", version: "1" } });
  });
}
