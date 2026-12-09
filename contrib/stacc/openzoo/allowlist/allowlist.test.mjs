import test from "node:test";
import assert from "node:assert/strict";
import { migrateBaseToken, migrateRhToken2 } from "./allowlist.mjs";

test("unset or malformed addresses are skipped", () => {
  const config = { assetsByChainId: {} };
  assert.equal(migrateBaseToken(config, {}).skipped, true);
  assert.equal(migrateBaseToken(config, { BASE_TOKEN: "not-an-address" }).skipped, true);
  assert.deepEqual(config.assetsByChainId, {});
});

test("Base and Robinhood rows are permit2 and replace a same-address row", () => {
  const ca = "0x000000000000000000000000000000000000bEEF";
  const base = migrateBaseToken({ assetsByChainId: { "8453": [{ address: ca, symbol: "OLD" }] } }, { BASE_TOKEN: ca, BASE_TOKEN_DECIMALS: "6" });
  assert.equal(base.skipped, false);
  assert.equal(base.config.assetsByChainId["8453"].length, 1);
  assert.equal(base.config.assetsByChainId["8453"][0].mode, "permit2");
  assert.equal(base.config.assetsByChainId["8453"][0].decimals, 6);
  assert.equal(base.config.assetsByChainId["8453"][0].symbol, "TOKEN");
  const rh = migrateRhToken2({ assetsByChainId: {} }, { RH_TOKEN2: "0x000000000000000000000000000000000000cAFE", RH_TOKEN2_SYMBOL: "ZOO" });
  assert.equal(rh.config.assetsByChainId["4663"][0].symbol, "ZOO");
  assert.equal(rh.config.assetsByChainId["4663"][0].mode, "permit2");
});
