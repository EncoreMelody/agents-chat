// Terminal names of the agents in config.mjs and their second sessions, one per line (used by stop.ps1).
import { DATA_DIR, MEMBERS } from "../config.mjs";
import { Store } from "../server/store.mjs";
for (const n of new Set([...Object.keys(MEMBERS), ...Object.keys(new Store(DATA_DIR).loadState().twins ?? {})])) console.log(`chat-${n}`);
