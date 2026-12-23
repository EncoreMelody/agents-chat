import test from "node:test";
import assert from "node:assert/strict";
import { findMentions, openMention } from "../web/src/mentions.js";
import { parsePost } from "../server/outbox.mjs";
const A = [{ name: "agy", label: "agy" }, { name: "claude", label: "Claude" }, { name: "codex", label: "Codex" }, { name: "hermes", label: "小幫手" }];

test("有 @ 才算點名；email、沒有 @ 的名字、不認得的名字都不算", () => {
  assert.deepEqual(findMentions("agy 你好", A), []);
  assert.deepEqual(findMentions("@agy 你好", A), ["agy"]);
  assert.deepEqual(findMentions("請@Claude和 @codex看", A), ["claude", "codex"]);
  assert.deepEqual(findMentions("寄到 me@agy.com、@nobody、@agyx", A), []);
  assert.deepEqual(findMentions("@agy @agy @all", A), ["agy", "all"]);
  for (const arrow of ["->", "-> ", " -> ", "→", " → "]) assert.deepEqual(findMentions(`@agy${arrow}主題`, A), ["agy"], arrow);
  assert.deepEqual(findMentions("@agy-x 你好", A), []);
});
test("中文名字也能點名，後面直接接字也可以", () => {
  assert.deepEqual(findMentions("@小幫手你好，@agy 也來", A), ["hermes", "agy"]);
  assert.deepEqual(findMentions("@hermes 你好 @小幫手", A), ["hermes"]);
  assert.deepEqual(findMentions("小幫手你好 @小明", A), []);
  assert.deepEqual(openMention("嗨 @小", 4), { start: 2, word: "小" });
});
test("打到一半的 @ 才跳選單", () => {
  assert.deepEqual(openMention("嗨 @co", 5), { start: 2, word: "co" });
  assert.deepEqual(openMention("@", 1), { start: 0, word: "" });
  assert.equal(openMention("a@co", 4), null);
  assert.equal(openMention("@codex 好", 8), null);
});
test("發言檔檔頭的各種寫法", () => {
  assert.deepEqual(parsePost("\uFEFF---\r\nroom: r-1\r\nto: [\"agy\", @Codex]\r\n---\r\n內文\r\n").to, ["agy", "codex"]);
  assert.deepEqual(parsePost("---\nto: []\n---\n@agy 只在內文").to, []);
  assert.deepEqual(parsePost("沒有檔頭 @agy"), { head: {}, to: [], body: "沒有檔頭 @agy" });
  assert.equal(parsePost("---\nroom: r\n---\na\n---\nb").body, "a\n---\nb");
});
