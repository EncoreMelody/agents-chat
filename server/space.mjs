// Finds (or makes) the Herdr space that shows our terminals.
// A terminal started without the label "herdr.space=<id>" runs, but the Herdr window never lists it.
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";

const run = (exe, args) => new Promise((resolve, reject) => {
  execFile(exe, args, { windowsHide: true, timeout: 15000, maxBuffer: 8 << 20 }, (e, out, err) => (e ? reject(new Error(`${e.message} ${err}`.trim())) : resolve(String(out))));
});

const find = async (exe, name) => (JSON.parse(await run(exe, ["ls"])).spaces ?? []).find((s) => s.name === name && !s.machine);

/** The space id, or null when the Herdr window is closed (terminals then start hidden). */
export async function spaceId({ app, name, folder }) {
  try {
    let s = await find(app, name);
    if (!s) {
      await run(app, ["do", "space.new", "--name", name, "--folder", folder, "--tab", "shell", "--focus", "false"]);
      for (let i = 0; i < 10 && !(s = await find(app, name)); i++) await new Promise((r) => setTimeout(r, 300));
    }
    return s?.id ?? null;
  } catch {
    return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { HERDR_APP, SPACE, WORKSPACE } = await import("../config.mjs");
  console.log((await spaceId({ app: HERDR_APP, name: SPACE, folder: WORKSPACE })) ?? "");
}
