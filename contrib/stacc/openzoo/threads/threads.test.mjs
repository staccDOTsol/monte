import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createThreadStore, tenantTurnRecord } from "./threads.mjs";

test("one context id follows the tenant", () => {
  const dir = mkdtempSync(join(tmpdir(), "threads-"));
  const store = createThreadStore(join(dir, "threads.json"));
  assert.equal(store.threadOf("acct"), undefined);
  store.remember("acct", "ctx-1");
  assert.equal(store.threadOf("acct"), "ctx-1");
  const again = createThreadStore(join(dir, "threads.json"));
  assert.equal(again.threadOf("acct"), "ctx-1");
  again.forget("acct");
  assert.equal(again.threadOf("acct"), undefined);
});

test("a completed turn keeps the last user text and the answer, capped", () => {
  const now = new Date("2026-09-19T12:00:00.000Z");
  const text = tenantTurnRecord(
    [{ role: "user", content: [{ text: "hello" }, { text: " there" }] }, { role: "assistant", content: "old" }],
    "answer",
    now,
  );
  assert.equal(text, "[2026-09-19T12:00:00.000Z] user: hello  there\nassistant: answer");
  assert.equal(tenantTurnRecord([], "   "), null);
  const long = tenantTurnRecord([{ role: "user", content: "q" }], "a".repeat(5000), now);
  assert.ok(long.endsWith("a".repeat(4000)));
});
