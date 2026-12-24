// Routing rules: who gets woken, when, and when a thread has to stop.
// No files, no network, no timers: time comes in as an argument, so every rule can be tested.

export const OWNER = "owner";
const HOUR = 3600_000;

export class Router {
  constructor({ limits, members, state = {} }) {
    this.limits = limits;
    this.members = members; // { name: { free } }
    this.pausedAll = state.pausedAll ?? false;
    this.rooms = state.rooms ?? {};     // id -> { id, title, members[], confidential, paused, created }
    this.threads = state.threads ?? {}; // id -> { room, handoffs, held: [{ agent, msgId }] }
    this.queue = state.queue ?? [];     // [{ agent, room, thread, msgId, at }]
    this.wakes = state.wakes ?? {};     // room -> [timestamps in the last hour]
    this.busy = {};                     // agent -> { room, thread, wakeId, at, posted }
    this.capNotified = {};
    // An agent taken out of the settings also leaves the saved rooms, or nobody could be added there any more.
    const known = (n) => Object.hasOwn(members, n);
    for (const r of Object.values(this.rooms)) r.members = r.members.filter(known);
    for (const t of Object.values(this.threads)) t.held = t.held.filter((h) => known(h.agent));
    this.queue = this.queue.filter((q) => known(q.agent));
  }

  snapshot() {
    const { pausedAll, rooms, threads, queue, wakes } = this;
    return { pausedAll, rooms, threads, queue, wakes };
  }

  // ---- rooms ----
  createRoom({ id, title, members, confidential = false, now }) {
    if (this.rooms[id]) throw new Error(`room exists: ${id}`);
    const room = { id, title, members: [], confidential, paused: false, created: now };
    room.members = this.checkMembers(members, confidential);
    this.rooms[id] = room;
    return room;
  }

  setMembers(id, members) {
    const room = this.room(id);
    room.members = this.checkMembers(members, room.confidential);
    this.drop(id);
    return room;
  }
  // What waits for somebody who is not in the room any more.
  drop(id) {
    const { members } = this.room(id);
    this.queue = this.queue.filter((q) => q.room !== id || members.includes(q.agent));
    for (const t of Object.values(this.threads)) if (t.room === id) t.held = t.held.filter((h) => members.includes(h.agent)); // "繼續" must not wake one who left
  }

  checkMembers(members, confidential) {
    const list = [...new Set(members ?? [])];
    for (const m of list) {
      if (!Object.hasOwn(this.members, m)) throw new Error(`沒有這位成員：${m}`);
      if (confidential && this.members[m].free) throw new Error(`機密房間不能加入免費模型的成員：${m}`);
    }
    if (!list.length) throw new Error("房間至少要有一位成員");
    return list;
  }

  // Its answer would have no place to go, so not while it works on something from this room.
  kick(id, name) {
    const room = this.room(id);
    if (!room.members.includes(name)) throw new Error("它不在這個房間");
    if (this.busy[name]?.room === id) throw new Error("它正在回這個房間的訊息，做完才能移出");
    room.members = room.members.filter((m) => m !== name); // the last one may go too: naming somebody lets them in again
    this.drop(id);
    return room;
  }

  // A second session was closed for good. A room that had only this one gets the first one instead.
  forget(name, instead) {
    for (const r of Object.values(this.rooms)) {
      if (!r.members.includes(name)) continue;
      r.members = r.members.filter((m) => m !== name);
      if (!r.members.length) r.members = [instead];
    }
    this.queue = this.queue.filter((q) => q.agent !== name);
    for (const t of Object.values(this.threads)) t.held = t.held.filter((h) => h.agent !== name);
    delete this.busy[name];
  }

  room(id) {
    if (!Object.hasOwn(this.rooms, id)) throw new Error(`沒有這個房間：${id}`);
    return this.rooms[id];
  }

  // ---- a message arrives ----
  // msg: { id, room, from, to[], thread?, at }. Returns { thread, handoffs, mentions, notices }.
  accept(msg) {
    const room = this.room(msg.room);
    const fromOwner = msg.from === OWNER;
    const notices = [];

    let threadId = msg.thread;
    if (!fromOwner && !threadId && this.busy[msg.from]?.room === msg.room) threadId = this.busy[msg.from].thread;
    if (!threadId || this.threads[threadId]?.room !== msg.room) threadId = msg.id;
    const thread = (this.threads[threadId] ??= { room: msg.room, handoffs: 0, held: [] });
    if (fromOwner) thread.handoffs = 0; // the owner speaking restarts the count

    let wanted = [...new Set(msg.to ?? [])];
    if (wanted.includes("all")) {
      wanted = wanted.filter((n) => n !== "all");
      if (fromOwner) wanted = [...new Set([...wanted, ...room.members])];
      else notices.push(`只有主人能點名全部成員，${msg.from} 的 all 沒有生效`);
    }
    const mentions = [];
    for (const name of wanted) {
      if (name === msg.from || name === OWNER) { if (name === OWNER && !fromOwner) mentions.push(OWNER); continue; }
      if (!room.members.includes(name)) { notices.push(`${name} 不在這個房間，沒有通知`); continue; }
      mentions.push(name);
      if (!fromOwner && thread.handoffs >= this.limits.maxHandoffs) {
        thread.held.push({ agent: name, msgId: msg.id });
        continue;
      }
      if (!fromOwner) thread.handoffs++;
      this.enqueue(name, msg.room, threadId, msg.id, msg.at);
    }
    if (!fromOwner && thread.held.some((h) => h.msgId === msg.id)) {
      notices.push(`這串已經轉手 ${this.limits.maxHandoffs} 次，先停下來，等主人按「繼續」`);
    }
    if (this.busy[msg.from]?.room === msg.room) this.busy[msg.from].posted = true;
    return { thread: threadId, handoffs: thread.handoffs, mentions, notices };
  }

  enqueue(agent, room, thread, msgId, at) {
    if (this.queue.some((q) => q.agent === agent && q.msgId === msgId)) return;
    this.queue.push({ agent, room, thread, msgId, at });
  }

  continueThread(id, now) {
    const thread = this.threads[id];
    if (!thread) throw new Error("找不到這串對話");
    const held = thread.held;
    thread.held = [];
    thread.handoffs = held.length;
    for (const h of held) this.enqueue(h.agent, thread.room, id, h.msgId, now);
    return held.length;
  }

  // ---- who can be woken now ----
  // online(agent) -> true when its terminal can take a message.
  due(now, online) {
    const out = [];
    const notices = [];
    if (this.pausedAll) return { wakes: out, notices };
    for (const agent of Object.keys(this.members)) {
      if (this.busy[agent] || !online(agent)) continue;
      const seen = new Set();
      for (const first of this.queue.filter((q) => q.agent === agent)) {
        const key = `${first.room}\n${first.thread}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (this.rooms[first.room]?.paused || this.rooms[first.room]?.archived) continue;
        const batch = this.queue.filter((q) => q.agent === agent && q.room === first.room && q.thread === first.thread);
        const newest = Math.max(...batch.map((q) => q.at));
        const oldest = Math.min(...batch.map((q) => q.at));
        if (now - newest < this.limits.debounceMs && now - oldest < this.limits.debounceMaxMs) continue;
        const recent = (this.wakes[first.room] ?? []).filter((t) => now - t < HOUR);
        this.wakes[first.room] = recent;
        if (recent.length >= this.limits.wakesPerRoomPerHour) {
          if (!this.capNotified[first.room]) {
            this.capNotified[first.room] = true;
            notices.push({ room: first.room, text: `這個房間一小時內已經叫醒 ${recent.length} 次，先排隊等額度空出來` });
          }
          continue;
        }
        this.capNotified[first.room] = false;
        recent.push(now);
        this.queue = this.queue.filter((q) => !batch.includes(q));
        this.busy[agent] = { room: first.room, thread: first.thread, at: now, posted: false, msgIds: batch.map((q) => q.msgId) };
        out.push({ agent, room: first.room, thread: first.thread, msgIds: batch.map((q) => q.msgId) });
        break;
      }
    }
    return { wakes: out, notices };
  }

  // The wake never reached the agent: give back its messages and its place in the hourly count.
  requeue({ agent, room, thread, msgIds }, now) {
    this.wakes[room]?.pop();
    for (const m of msgIds) this.enqueue(agent, room, thread, m, now);
  }

  // The agent stopped working (or the owner released it). Returns what it was doing.
  release(agent) {
    const was = this.busy[agent] ?? null;
    delete this.busy[agent];
    return was;
  }

  pause(roomId, paused) {
    if (roomId == null) this.pausedAll = Boolean(paused);
    else this.room(roomId).paused = Boolean(paused);
  }

  // Put a room away: nothing waiting in it may wake anybody later. The history stays.
  archive(id, archived) {
    const room = this.room(id);
    room.archived = Boolean(archived);
    if (!room.archived) return;
    this.queue = this.queue.filter((q) => q.room !== id);
    for (const t of Object.values(this.threads)) if (t.room === id) t.held = [];
  }

  queued(agent) { return this.queue.filter((q) => q.agent === agent).length; }

  roomState(id) {
    const room = this.room(id);
    const waiting = Object.entries(this.threads).filter(([, t]) => t.room === id && t.held.length)
      .map(([thread, t]) => ({ thread, held: t.held.map((h) => h.agent) }));
    return {
      ...room, waiting,
      working: Object.entries(this.busy).filter(([, b]) => b.room === id).map(([a]) => a),
      doing: Object.fromEntries(Object.entries(this.busy).filter(([, b]) => b.room === id).map(([a, b]) => [a, { at: b.at, step: b.posted ? "end" : b.acked ? "work" : b.started ? "read" : "send" }])),
      queued: this.queue.filter((q) => q.room === id).map((q) => q.agent),
    };
  }
}
