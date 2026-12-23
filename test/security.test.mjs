import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import mqtt from "mqtt";
import { boot, page, until, sleep } from "./fake.mjs";

const quiet = async () => {};
const msgs = (x, room) => x.app.store.messages(room);

test("安全：Origin、Host、權杖、唯讀 TCP、遺言、上層路徑", async (t) => {
  const x = await boot({ agy: quiet });
  t.after(() => x.app.close());
  await assert.rejects(page(x.base, { origin: "http://evil.example" }));
  await assert.rejects(page(x.base, { token: "wrong" }));
  await assert.rejects(page(x.base, { user: "agy" }));
  const raw = (path, headers) => new Promise((ok) => http.get({ host: "127.0.0.1", port: x.app.port, path, headers }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(await raw("/api/bootstrap", { Host: "evil.example" }), 403);
  assert.equal(await raw("/api/bootstrap", { "Sec-Fetch-Site": "cross-site" }), 403);
  assert.equal(await raw("/..%2f..%2fconfig.mjs", {}), 404);
  assert.equal(await raw("/..%5c..%5cconfig.mjs", {}), 404);

  const p = await page(x.base); t.after(() => p.c.end(true));
  const { room } = await p.cmd({ do: "room.create", title: "看", members: ["agy"] });
  const url = `mqtt://127.0.0.1:${x.app.mqttPort}`;
  const ro = mqtt.connect(url, { username: "owner", password: p.token, reconnectPeriod: 0 }); // even with the token: TCP only reads
  t.after(() => ro.end(true));
  await new Promise((ok) => ro.once("connect", ok));
  const got = [];
  ro.on("message", (topic) => got.push(topic));
  await ro.subscribeAsync("chat/#");
  ro.on("error", () => {});
  await until(() => got.includes(`chat/rooms/${room}/state`)); // it can read; writing below gets it thrown out
  ro.publish("chat/cmd", JSON.stringify({ do: "say", room, text: "冒充" }));
  ro.publish(`chat/rooms/${room}/messages`, "{}");
  await sleep(400);
  assert.equal(msgs(x, room).length, 0);
  assert.ok(got.includes(`chat/rooms/${room}/state`));
  assert.ok(!got.includes(`chat/rooms/${room}/messages`) && !got.includes("chat/cmd"));
  const will = mqtt.connect(url, { reconnectPeriod: 0, will: { topic: "chat/cmd", payload: "{}" } });
  will.on("error", () => {});
  assert.equal(await Promise.race([new Promise((ok) => will.once("connect", () => ok("connected"))), new Promise((ok) => will.once("close", () => ok("refused")))]), "refused");
  // the page itself may only publish commands
  p.c.on("error", () => {});
  p.c.publish("chat/bridge/status", JSON.stringify({ online: false }), { retain: true });
  await sleep(200);
  assert.equal(p.seen.filter((s) => s.topic === "chat/bridge/status").at(-1).m.online, true);
});

test("指令寫錯會回錯誤，不會弄倒橋接器", async (t) => {
  const x = await boot({ agy: quiet });
  t.after(() => x.app.close());
  const p = await page(x.base); t.after(() => p.c.end(true));
  for (const c of [{ do: "constructor" }, { do: "say", room: "../../x", text: "a" }, { do: "say", room: "__proto__", text: "a" }, { do: "room.create", title: "", members: ["agy"] }, { do: "task", room: "r" }, { do: "thread.continue", thread: "x" }]) {
    assert.equal((await p.cmd(c)).ok, false, JSON.stringify(c));
  }
  p.c.publish("chat/cmd", "not json"); p.c.publish("chat/cmd", "null");
  assert.equal((await p.cmd({ do: "room.create", title: "還活著", members: ["agy"] })).ok, true);
});
