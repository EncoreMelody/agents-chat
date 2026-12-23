// Several sessions of one agent: "agy", "agy-2", "agy-3".
const number = (a) => a.name.slice(a.of.length + 1);
export const badge = (a) => (a.of ? number(a) : null);

// Who said this. A session that was closed for good still has the colour and the icon of its first one.
export function speaker(agents, name) {
  const here = agents.find((a) => a.name === name);
  if (here) return here;
  const m = /^(.+)-(\d+)$/.exec(name);
  const base = m && agents.find((a) => a.name === m[1] && !a.of);
  return base ? { ...base, name, of: base.name, label: `${base.label}-${m[2]}`, title: "", online: false, launching: null, launchError: null, attention: false } : undefined;
}

// It has something to do, so the next message waits in line.
export const tied = (a) => a.online && Boolean(a.room || a.queued > 0 || a.state === "working" || a.state === "blocked");

// The one named while it is busy, and who could do it instead: a free session of the same agent, or a new one.
export function jam(agents, named) {
  const busy = named.map((n) => agents.find((a) => a.name === n)).find((a) => a && tied(a));
  if (!busy) return null;
  const base = busy.of ?? busy.name;
  const free = agents.find((a) => (a.of ?? a.name) === base && !named.includes(a.name) && a.online && !a.launching && !tied(a) && (a.state === "idle" || a.state === "done"));
  return free || busy.more ? { busy, free: free ?? null } : null;
}
