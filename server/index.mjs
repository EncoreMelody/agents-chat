import * as config from "../config.mjs";
import { createApp } from "./app.mjs";
import { Herdr } from "./herdr.mjs";
import { spaceId } from "./space.mjs";

const inHerdr = Boolean(process.env.HC_TERMINAL_ID);
// Reporting a state is what makes Herdr wrap our text in <hc from="...">. See cline-herdr.mjs.
const report = (state) => inHerdr && process.stdout.write(`\x1b]7501;state=${state}:app=agents-chat\x1b\\`);
const log = (s) => console.log(`${new Date().toLocaleTimeString("zh-TW", { hour12: false })} ${s}`);

const herdr = new Herdr({ hc: config.HC, spawnCheck: config.SPAWN_CHECK, log,
  space: () => spaceId({ app: config.HERDR_APP, name: config.SPACE, folder: config.WORKSPACE }) });
const app = await createApp({ config, herdr, log });
report("idle");
log(`agents-chat: http://${config.HOST}:${app.port}/   MQTT (read only): ${config.HOST}:${app.mqttPort}   pid ${process.pid}`);
if (!inHerdr) log("注意：橋接器不在 Herdr 終端裡，送給代理的字不會有 <hc from> 標籤");

let closing = false;
for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    report("clear");
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 3000))]);
    process.exit(0);
  });
}
