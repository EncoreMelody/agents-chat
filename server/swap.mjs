// Puts a freshly written file in the place of the old one. Windows refuses that (EPERM) while another program has the file
// open, even only to read it: a virus scanner, a backup, a sync client. They let go within moments, so try again for a while.
import { renameSync } from "node:fs";

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); // the callers save in one go, without await

export function swap(from, to, { tries = 12, waitMs = 40, rename = renameSync } = {}) {
  for (let i = 1; ; i++) {
    try { return rename(from, to); } catch (e) {
      if (!BUSY.has(e.code) || i >= tries) throw e;
      pause(waitMs);
    }
  }
}
