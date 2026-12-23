// A reboot, as far as Herdr is concerned:  node test/reboot.mjs
// Uses a Herdr core of its own (HC_SESSION), so the real one and its terminals are never touched. No quota.
process.env.HC_SESSION = `reboot-test-${process.pid}`;
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import * as real from "../config.mjs";
import { createApp } from "../server/app.mjs";
import { Herdr } from "../server/herdr.mjs";
import { until } from "./fake.mjs";

const hc = (...a) => { try { return execFileSync(real.HC, a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20000 }); } catch (e) { return String(e.stdout); } };
const json = (...a) => JSON.parse(hc(...a));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "agents-chat-reboot-"));
const agent = join(dir, "agent.cjs");
writeFileSync(agent, `process.stdout.write("\\x1b]7501;state=idle:app=probe\\x1b\\\\"); setInterval(() => {}, 1000);`);
const cli = { shows: /x/g, list: async () => [], session: (i) => i.labels?.["resume.session"] ?? null, argv: ({ run, args, session }) => [...run, ...args, ...(session ? ["--resume", session] : [])] };
const member = { label: "x", color: "#000", free: false, run: ["node", agent], args: ["--ours"], cli: "probe", model: "" };
const logs = [];
let app;
const bridge = async () => {
  const herdr = new Herdr({ hc: real.HC, spawnCheck: join(dir, "ok.ps1"), log: (s) => logs.push(s) });
  app = await createApp({ herdr, log: (s) => logs.push(s), config: { ...real, HTTP_PORT: 0, MQTT_PORT: 0, DATA_DIR: join(dir, "data"), WORKSPACE: join(dir, "ws"), LAUNCH: { gapMs: 100, retryMs: 100, tries: 3, checkMs: 1000 }, CLIS: { probe: cli }, MEMBERS: { one: { ...member }, two: { ...member }, three: { ...member } } } });
  return herdr;
};
writeFileSync(join(dir, "ok.ps1"), "exit 0");

hc("ls"); // starts the core of this test
await wait(1500);
const mine = json("server", "status").pid;
const theirs = JSON.parse(execFileSync(real.HC, ["server", "status"], { encoding: "utf8", env: { ...process.env, HC_SESSION: "" } })).pid;
assert.ok(mine && mine !== theirs, "this must be a core of its own");
try {
  for (const n of ["one", "two"]) hc("run", "--bg", "--no-parent", "--keep", "--name", `chat-${n}`, "--label", `resume.session=talk-${n}`, "--cwd", dir, "--", "node", agent, "--ours");
  let h = await bridge();
  assert.deepEqual(Object.keys(h.terminals).sort(), ["one", "two"], "our own terminals count as online");
  assert.deepEqual(h.revived, {});
  await app.close();

  const reboot = async () => { hc("server", "stop"); await wait(1500); hc("ls"); await wait(2500); };
  await reboot();
  assert.match(json("get", "chat-one").argv[0], /pwsh|powershell/, "Herdr did put a shell in the old terminal");

  h = await bridge();
  assert.deepEqual(h.terminals, {}, "a shell is not an agent");
  await until(() => h.terminals.one?.state === "idle" && h.terminals.two?.state === "idle", 30000);
  for (const n of ["one", "two"]) assert.deepEqual(json("get", `chat-${n}`).argv.slice(1), [agent, "--ours", "--resume", `talk-${n}`]);
  assert.deepEqual(h.revived, {});
  assert.equal(h.terminals.three, undefined, "who was not here before stays away");
  assert.equal(json("ls").terminals.length, 2, "the empty shells are gone");

  // Once more, before anybody spoke: like agy, the program has not told Herdr its conversation yet.
  assert.equal(json("get", "chat-one").labels?.["resume.session"], undefined);
  for (const n of ["one", "two"]) hc("keep", `chat-${n}`); // the Herdr window does this for the terminals it shows
  await app.close();
  await reboot();
  h = await bridge();
  await until(() => h.terminals.one?.state === "idle" && h.terminals.two?.state === "idle", 30000);
  for (const n of ["one", "two"]) assert.deepEqual(json("get", `chat-${n}`).argv.slice(1), [agent, "--ours", "--resume", `talk-${n}`]);
  console.log("REBOOT OK");
} catch (e) {
  console.error(e.message, "\n", logs.join("\n"), "\n", hc("ls", "--all"));
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  console.log("core of the test:", hc("server", "stop").trim());
  await wait(500);
  rmSync(dir, { recursive: true, force: true });
  rmSync(join(homedir(), "AppData", "Local", "herdr-core", process.env.HC_SESSION), { recursive: true, force: true });
  process.exit();
}
