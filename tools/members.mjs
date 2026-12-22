// Terminal names of the agents in config.mjs, one per line (used by stop.ps1).
import { MEMBERS } from "../config.mjs";
for (const n of Object.keys(MEMBERS)) console.log(`chat-${n}`);
