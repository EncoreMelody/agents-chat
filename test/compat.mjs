// npm run test:compat : builds the page and runs all tests on every Node version we promise to support.
// Run it before every push. Older versions are fetched by npx into its cache; nothing is installed on this PC.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const oldest = /\d+\.\d+\.\d+/.exec(JSON.parse(readFileSync("package.json", "utf8")).engines.node)[0]; // the one in the README
const VERSIONS = [oldest, "24", process.versions.node]; // add new even versions here

const run = (line) => new Promise((ok) => {
  const p = spawn(line, { shell: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (out += b));
  p.on("close", (code) => ok({ code, out }));
});

const tmp = mkdtempSync(join(tmpdir(), "agents-chat-compat-"));
let builds = Promise.resolve(); // one after the other: Vite refuses two builds of one project at a time
const results = await Promise.all(VERSIONS.map(async (v) => {
  const node = v === process.versions.node ? "node" : `npx -y node@${v}`;
  const real = (await run(`${node} --version`)).out.trim().split("\n").at(-1);
  const build = await (builds = builds.then(() => run(`${node} node_modules/vite/bin/vite.js build --outDir "${join(tmp, v)}" --emptyOutDir`)));
  const tests = await run(`${node} --test --test-reporter=tap "test/*.test.mjs"`);
  const n = (k) => Number(new RegExp(`^# ${k} (\\d+)`, "m").exec(tests.out)?.[1] ?? 0);
  const good = real.startsWith(`v${v}`) && !build.code && !tests.code && n("pass") > 1;
  console.log(`${good ? "OK  " : "FAIL"} Node ${real}: build ${build.code ? "failed" : "ok"}, tests ${n("pass")} passed, ${n("fail")} failed`);
  if (build.code) console.log(build.out.slice(-1500));
  if (tests.code) console.log(tests.out.split(/^(?=\s*(?:not )?ok \d)/m).filter((b) => /^\s*not ok/.test(b)).map((b) => b.slice(0, 1500)).join("\n") || tests.out.slice(-1500));
  return good;
}));
rmSync(tmp, { recursive: true, force: true });
process.exitCode = results.every(Boolean) ? 0 : 1;
