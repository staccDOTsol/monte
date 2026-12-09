import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_BASE_RPC, baseRpcUrl } from "./base-rpc.mjs";

test("Base RPC defaults to publicnode and honors an override", () => {
  assert.equal(baseRpcUrl({}), DEFAULT_BASE_RPC);
  assert.equal(baseRpcUrl({ OPENZOO_BASE_RPC: "https://example.test/base" }), "https://example.test/base");
  assert.equal(DEFAULT_BASE_RPC, "https://base-rpc.publicnode.com");
});
