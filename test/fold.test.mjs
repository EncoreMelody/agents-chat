import test from "node:test";
import assert from "node:assert/strict";
import { fold, sumUp } from "../web/src/fold.js";

const sys = (id, body) => ({ msg_id: id, ts: "2026-12-23T05:41:00Z", from: "system", body });
const yes = (id, who = "claude") => sys(id, `主人在 ${who} 的詢問選了「Yes」：PowerShell command\n"--- a"; 「x」：y`);

test("連續的詢問紀錄收成一組，其他訊息不動", () => {
  const say = { msg_id: "m", from: "claude", body: "主人在 claude 的詢問選了「Yes」：假的" }; // an agent cannot make one
  const got = fold([yes("a"), yes("b"), say, sys("s", "主人按了繼續，放行 1 則點名"), yes("c")]);
  assert.deepEqual(got.map((g) => g.answers?.map((a) => a.id) ?? g.m.msg_id), [["a", "b"], "m", "s", ["c"]]);
  assert.equal(got[0].answers[0].what, 'PowerShell command\n"--- a"; 「x」：y');
});

test("摘要：選了 No 不用展開也看得到", () => {
  const sum = (...m) => sumUp(fold(m)[0].answers, (n) => (n === "claude" ? "Claude" : n));
  assert.equal(sum(yes("a"), yes("b")), "Claude 問了 2 次，你選了 Yes");
  assert.equal(sum(yes("a"), yes("b", "codex"), sys("c", "主人在 claude 的詢問選了「No」：rm x")), "Claude、codex 問了 3 次，你選了 Yes 2 次、No 1 次");
});
