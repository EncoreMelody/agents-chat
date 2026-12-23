// A second (third...) session of the same agent: "agy-2" beside "agy". It is a member like any other, with its
// own terminal, conversation, mail folders and queue. Only its settings come from the first one.

// Everybody of one family, the first one first.
export const family = (members, name) => {
  const base = members[name]?.of ?? name;
  return Object.keys(members).filter((n) => n === base || members[n].of === base);
};

// The lowest free number. A name that config.mjs uses for something else is skipped.
export function nextName(members, base) {
  for (let i = 2; ; i++) if (!Object.hasOwn(members, `${base}-${i}`)) return `${base}-${i}`;
}

export function twinOf(members, base, name) {
  const m = members[base];
  // An argument that points at the first one's own mail folder (codex: --add-dir) has to point at the new one's.
  const own = (a) => (a.endsWith(`/outbox/${base}`) ? `${a.slice(0, -base.length)}${name}` : a);
  return { ...m, of: base, label: `${m.label}-${name.slice(base.length + 1)}`, ...(m.args && { args: m.args.map(own) }) };
}

// names: the order on the page. A new one stands behind its family.
export function addTwin(members, names, base, name) {
  members[name] = twinOf(members, base, name);
  const last = Math.max(...family(members, base).map((n) => names.indexOf(n)));
  names.splice(last + 1, 0, name);
}

export const savedTwins = (members) => Object.fromEntries(Object.entries(members).filter(([, m]) => m.of).map(([n, m]) => [n, m.of]));
