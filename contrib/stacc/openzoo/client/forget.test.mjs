import test from "node:test";
import assert from "node:assert/strict";
import { forgetContextsRemote } from "./forget.mjs";

test("forget deletes on the gateway and still drops a local row when the gateway fails", async () => {
  const map = {
    "https://zoo.example": {
      abc123: { context_id: "ctx/1" },
      zzz999: { context_id: "keep" },
    },
  };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/ctx%2F1")) return { status: 200, async text() { return ""; } };
    return { status: 500, async text() { return "nope"; } };
  };
  const ok = await forgetContextsRemote("abc", { map, fetchImpl, headers: { "x-test": "1" } });
  assert.equal(ok.removed, 1);
  assert.equal(ok.deleted, 1);
  assert.equal(ok.failed.length, 0);
  assert.equal(map["https://zoo.example"].zzz999.context_id, "keep");
  assert.equal(calls[0].init.method, "DELETE");
  assert.equal(calls[0].init.headers["x-test"], "1");

  map["https://zoo.example"].fail1 = { context_id: "no" };
  const bad = await forgetContextsRemote("fail", { map, fetchImpl, headers: {} });
  assert.equal(bad.removed, 1);
  assert.equal(bad.deleted, 0);
  assert.equal(bad.failed[0].status, 500);
  assert.equal(map["https://zoo.example"].fail1, undefined);
});
