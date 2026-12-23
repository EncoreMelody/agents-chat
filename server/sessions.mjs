// Which conversation each agent was in, and in which room: data/sessions.jsonl, only ever appended.
// The programs keep the conversations themselves; this is only the list to find one again.
// A line: { no, at, agent, of, session, room }. "no" never changes, so a number read yesterday still works.
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const AGAIN_MS = 10 * 60000; // the same conversation in the same room: a new line only after this long

// The list with what the owner knows them by: rooms with their names, and the last words. For the page and for "chatroom sessions".
export function described(sessions, rooms, messages) {
  return sessions.list().map((e) => {
    const inRooms = e.rooms.map((id) => rooms?.[id]).filter(Boolean);
    const said = inRooms.flatMap((r) => messages(r.id).filter((m) => m.from === e.agent && sessions.at(e.agent, m.ts) === e.session)).reduce((a, m) => (a && a.ts > m.ts ? a : m), null);
    return { ...e, rooms: inRooms, said, last: said && said.ts > e.last ? said.ts : e.last };
  }).sort((a, b) => b.last.localeCompare(a.last));
}
export const firstWords = (body, n) => [...body.replace(/\s+/g, " ")].slice(0, n).join("");

const key = (of, session) => `${of}\n${session}`;

export class Sessions {
  constructor(path) {
    this.path = path;
    this.rows = [];
    if (existsSync(path)) for (const l of readFileSync(path, "utf8").split("\n")) {
      try { const r = JSON.parse(l); if (r.no && r.agent && r.session) this.rows.push(r); } catch { /* empty, or cut off by a crash */ }
    }
  }

  // Called for everything an agent says; writes only when there is something new to know.
  note({ agent, of = agent, session, room = null, at }) {
    if (!/^\w[\w.-]{0,79}$/.test(session ?? "")) return null;
    const known = this.rows.find((r) => key(r.of, r.session) === key(of, session));
    const same = this.rows.findLast((r) => r.agent === agent);
    const here = same?.session === session && this.rows.findLast((r) => r.agent === agent && r.session === session && r.room === room);
    if (here && Date.parse(at) - Date.parse(here.at) < AGAIN_MS) return known.no;
    const row = { no: known?.no ?? Math.max(0, ...this.rows.map((r) => r.no)) + 1, at, agent, of, session, room };
    appendFileSync(this.path, `${JSON.stringify(row)}\n`);
    this.rows.push(row);
    return row.no;
  }

  // One entry per conversation, the latest first. rooms: the latest first.
  list() {
    const all = new Map();
    for (const r of [...this.rows].sort((a, b) => a.at.localeCompare(b.at))) {
      const e = all.get(r.no) ?? { no: r.no, of: r.of, session: r.session, first: r.at, rooms: [] };
      Object.assign(e, { agent: r.agent, last: r.at, rooms: r.room ? [r.room, ...e.rooms.filter((x) => x !== r.room)] : e.rooms });
      all.set(r.no, e);
    }
    return [...all.values()].sort((a, b) => b.last.localeCompare(a.last));
  }
  find(no) { return this.list().find((e) => e.no === no) ?? null; }
  of(agent, session) { return this.list().find((e) => e.agent === agent && e.session === session) ?? null; }
  latest(agent) { return this.list().find((e) => e.agent === agent) ?? null; }

  // The conversation this agent was in at that time.
  at(agent, ts) { return this.rows.filter((r) => r.agent === agent && r.at <= ts).reduce((a, r) => (a && a.at > r.at ? a : r), null)?.session ?? null; }
  // When another conversation took its place for the last time, or null: it still is the latest one.
  leftAt(agent, session) {
    const mine = this.rows.filter((r) => r.agent === agent).sort((a, b) => a.at.localeCompare(b.at));
    return mine[mine.findLastIndex((r) => r.session === session) + 1]?.at ?? null;
  }
}
