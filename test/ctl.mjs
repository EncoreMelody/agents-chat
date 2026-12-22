// Owner commands from a shell, for trying things without the page:  node test/ctl.mjs '{"do":"pause.all","paused":true}'
import { page } from "./fake.mjs";
const base = `http://127.0.0.1:${process.env.AGENTS_CHAT_PORT ?? 18990}`;
const p = await page(base);
for (const a of process.argv.slice(2)) console.log(JSON.stringify(await p.cmd(JSON.parse(a))));
if (process.argv.length === 2) {
  const b = await (await fetch(`${base}/api/bootstrap`)).json();
  for (const a of b.agents) console.log(a.name, a.state, a.kind ?? "", a.terminal ?? "", a.launching ?? "", a.launchError ?? "", `queued=${a.queued}`, a.room ?? "");
  console.log(JSON.stringify(b.bridge));
  for (const r of b.rooms) { console.log(`\n== ${r.id} ${r.title} [${r.members}] waiting=${JSON.stringify(r.waiting)}`); for (const m of r.messages.slice(-12)) console.log(`  ${m.ts.slice(11, 19)} ${m.from} -> [${m.to}] ${m.body.slice(0, 400).replaceAll("\n", "\n      ")}`); }
}
p.c.end(true); process.exit();
