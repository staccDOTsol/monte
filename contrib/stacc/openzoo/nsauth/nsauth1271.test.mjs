import test from "node:test";
import assert from "node:assert/strict";
import {
  evmChainIdOf,
  evmNamespaceDigest,
  namespaceMessage,
  verifySignedNamespace1271,
} from "./nsauth1271.mjs";

const WINDOW = 5 * 60 * 1000;
const account = "0x" + "a".repeat(40);
const sig = "ab".repeat(65);

test("1271 magic value accepts and the calldata carries the EIP-191 digest", async () => {
  const ts = String(Date.now());
  let seen = null;
  const okCall = async (to, data) => {
    seen = { to, data };
    return "0x1626ba7e" + "0".repeat(56);
  };
  const r = await verifySignedNamespace1271(
    { namespace: "square", signature: sig, signer: account, timestamp: ts, chain: "eip155:4663" },
    WINDOW,
    okCall,
  );
  assert.equal(r.ok, true);
  assert.equal(r.signer, account);
  assert.equal(r.chain, "evm");
  assert.equal(seen.to, account);
  assert.ok(seen.data.startsWith("0x1626ba7e"));
  const digest = evmNamespaceDigest(namespaceMessage("square", ts)).slice(2);
  assert.equal(seen.data.slice(10, 74), digest);
});

test("any other return value rejects", async () => {
  const ts = String(Date.now());
  const bad = await verifySignedNamespace1271(
    { namespace: "square", signature: sig, signer: account, timestamp: ts },
    WINDOW,
    async () => "0x" + "0".repeat(64),
  );
  assert.equal(bad.ok, false);
});

test("the replay window still applies", async () => {
  const old = await verifySignedNamespace1271(
    { namespace: "square", signature: sig, signer: account, timestamp: String(Date.now() - WINDOW - 1000) },
    WINDOW,
    async () => "0x1626ba7e" + "0".repeat(56),
  );
  assert.equal(old.ok, false);
});

test("chain header maps to a chain id", () => {
  assert.equal(evmChainIdOf("eip155:4663", 8453), 4663);
  assert.equal(evmChainIdOf("evm", 8453), 8453);
  assert.equal(evmChainIdOf("solana", 8453), undefined);
});
