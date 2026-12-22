// Saving on Windows: another program that reads the file at the wrong moment must not lose data or stop the bridge.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { swap } from "../server/swap.mjs";
import { boot, page, until } from "./fake.mjs";

const refuse = (code) => Object.assign(new Error(`${code}: operation not permitted`), { code });

test("換檔遇到別的程式占用會重試，其他錯誤馬上回報", () => {
  const dir = mkdtempSync(join(tmpdir(), "agents-chat-"));
  try {
    const [a, b] = [join(dir, "a.tmp"), join(dir, "a")];
    writeFileSync(a, "new"); writeFileSync(b, "old");
    let left = 3;
    swap(a, b, { waitMs: 1, rename: () => { if (left--) throw refuse("EPERM"); writeFileSync(b, readFileSync(a)); } });
    assert.equal(readFileSync(b, "utf8"), "new");
    let calls = 0;
    assert.throws(() => swap(a, b, { tries: 4, waitMs: 1, rename: () => { calls++; throw refuse("EBUSY"); } }), /EBUSY/);
    assert.equal(calls, 4);
    calls = 0;
    assert.throws(() => swap(a, b, { waitMs: 1, rename: () => { calls++; throw refuse("ENOENT"); } }), /ENOENT/);
    assert.equal(calls, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("存檔一直失敗時橋接器不會停，之後會補存", async () => {
  const x = await boot({ agy: () => {} });
  const p = await page(x.base);
  const real = x.app.store.saveState.bind(x.app.store);
  let failed = 0;
  x.app.store.saveState = () => { failed++; throw refuse("EPERM"); };
  const { room } = await p.cmd({ do: "room.create", title: "存檔測試", members: ["agy"] });
  x.herdr.onChange(); // comes straight from a Herdr event: nothing above it would catch an error
  await until(() => failed > 2);
  assert.ok((await fetch(`${x.base}/api/bootstrap`)).ok);
  x.app.store.saveState = real;
  await until(() => x.app.store.loadState().router?.rooms?.[room]);
  p.c.end(true); await x.app.close();
});
