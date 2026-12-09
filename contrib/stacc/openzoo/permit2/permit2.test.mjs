import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getAddress } from "viem";
import { EXACT_PERMIT2_PROXY, PERMIT2_ADDRESS, PERMIT2_WITNESS_TYPES, isPermit2Payload, verifyPermit2, settlePermit2 } from "./permit2.mjs";

const payer = privateKeyToAccount(generatePrivateKey());
const TOKEN = "0xC921Abbe67002f638dbD1e353b204767b280A369";
const PAY_TO = "0x26E8134eCC3af5cCE32f34B03E7BD2f318B25158";
const n = { caip2: "eip155:4663", confirmations: 1 };
const asset = { address: TOKEN, symbol: "TOKEN", decimals: 18, mode: "permit2" };
const AMOUNT = "1500000000000000000";
const req = { scheme: "exact", network: n.caip2, asset: TOKEN, payTo: PAY_TO, maxAmountRequired: AMOUNT, amount: AMOUNT };

async function signed(overrides = {}, sigOverride) {
  const now = Math.floor(Date.now() / 1000);
  const a = {
    from: payer.address,
    permitted: { token: TOKEN, amount: AMOUNT },
    spender: EXACT_PERMIT2_PROXY,
    nonce: "123456789",
    deadline: String(now + 300),
    witness: { to: PAY_TO, validAfter: "0" },
    ...overrides,
  };
  // Exactly what @x402/evm's client signs (signPermit2Authorization).
  const signature = sigOverride ?? await payer.signTypedData({
    domain: { name: "Permit2", chainId: 4663, verifyingContract: PERMIT2_ADDRESS },
    types: PERMIT2_WITNESS_TYPES,
    primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: getAddress(a.permitted.token), amount: BigInt(a.permitted.amount) },
      spender: getAddress(a.spender), nonce: BigInt(a.nonce), deadline: BigInt(a.deadline),
      witness: { to: getAddress(a.witness.to), validAfter: BigInt(a.witness.validAfter) },
    },
  });
  return { x402Version: 1, scheme: "exact", network: n.caip2, payload: { signature, permit2Authorization: a } };
}

function clients({ balance = 10n ** 20n, allowance = 2n ** 160n, simulateFails = null, status = "success" } = {}) {
  const calls = [];
  const pc = {
    async readContract({ functionName }) { return functionName === "balanceOf" ? balance : allowance; },
    async simulateContract(x) { calls.push(["simulate", x]); if (simulateFails) throw new Error(simulateFails); return {}; },
    async waitForTransactionReceipt({ hash }) { return { status, transactionHash: hash }; },
  };
  const wc = () => ({
    account: { address: "0xEA55E489a825319Fad7A537F31d661d391696cC4" }, chain: { id: 4663 },
    async writeContract(x) { calls.push(["write", x]); return "0xhash"; },
  });
  return { pc, wc, calls };
}

test("detects permit2 vs eip3009 payloads", async () => {
  assert.equal(isPermit2Payload(await signed()), true);
  assert.equal(isPermit2Payload({ payload: { authorization: {}, signature: "0x" } }), false);
});

test("a correctly signed authorization verifies and settles through the proxy", async () => {
  const c = clients();
  const v = await verifyPermit2(n, asset, await signed(), req, c);
  assert.equal(v.isValid, true, v.invalidReason);
  assert.equal(getAddress(v.payer), payer.address);
  const s = await settlePermit2(n, asset, await signed(), req, c);
  assert.equal(s.success, true, s.errorReason);
  const write = c.calls.find(([k]) => k === "write")[1];
  assert.equal(write.address, EXACT_PERMIT2_PROXY);
  assert.equal(write.functionName, "settle");
  assert.equal(write.args[1], payer.address);
  assert.equal(write.args[2].to, PAY_TO);
  assert.equal(write.args[0].permitted.amount, BigInt(AMOUNT));
});

test("a signed amount above the quote still verifies (payer moves what they signed)", async () => {
  const v = await verifyPermit2(n, asset, await signed({ permitted: { token: TOKEN, amount: "2000000000000000000" } }), req, clients());
  assert.equal(v.isValid, true, v.invalidReason);
});

test("rejects tampering after signing", async () => {
  for (const [why, tamper] of [
    ["recipient", (p) => { p.payload.permit2Authorization.witness.to = payer.address; }],
    ["amount", (p) => { p.payload.permit2Authorization.permitted.amount = "1"; }],
    ["payer", (p) => { p.payload.permit2Authorization.from = PAY_TO; }],
  ]) {
    const p = await signed();
    tamper(p);
    const v = await verifyPermit2(n, asset, p, req, clients());
    assert.equal(v.isValid, false, why);
  }
});

test("rejects the wrong spender, payTo, token, and stale or short authorizations", async () => {
  const now = Math.floor(Date.now() / 1000);
  const cases = [
    [{ spender: PERMIT2_ADDRESS }, /spender/],
    [{ witness: { to: payer.address, validAfter: "0" } }, /payTo/],
    [{ permitted: { token: PAY_TO, amount: AMOUNT } }, /token mismatch/],
    [{ deadline: String(now - 1) }, /expired/],
    [{ witness: { to: PAY_TO, validAfter: String(now + 600) } }, /not yet valid/],
    [{ permitted: { token: TOKEN, amount: "1" } }, /below required/],
  ];
  for (const [o, re] of cases) {
    const v = await verifyPermit2(n, asset, await signed(o), req, clients());
    assert.equal(v.isValid, false);
    assert.match(v.invalidReason, re);
  }
});

test("asset must match the row by address", async () => {
  const v = await verifyPermit2(n, asset, await signed(), { ...req, asset: PAY_TO }, clients());
  assert.equal(v.isValid, false);
  assert.match(v.invalidReason, /asset mismatch/);
});

test("names balance and the missing Permit2 approval distinctly", async () => {
  const poor = await verifyPermit2(n, asset, await signed(), req, clients({ balance: 1n }));
  assert.match(poor.invalidReason, /balance insufficient/);
  assert.equal(poor.balance, "1");
  const unapproved = await verifyPermit2(n, asset, await signed(), req, clients({ allowance: 0n }));
  assert.match(unapproved.invalidReason, new RegExp(`allowance required: approve ${PERMIT2_ADDRESS}`));
});

test("a settle that would revert (spent nonce) is refused before gas is spent", async () => {
  const c = clients({ simulateFails: "InvalidNonce()" });
  const v = await verifyPermit2(n, asset, await signed(), req, c);
  assert.equal(v.isValid, false);
  assert.match(v.invalidReason, /InvalidNonce/);
  const s = await settlePermit2(n, asset, await signed(), req, c);
  assert.equal(s.success, false);
  assert.equal(c.calls.some(([k]) => k === "write"), false);
});

test("a reverted receipt is not a success", async () => {
  const s = await settlePermit2(n, asset, await signed(), req, clients({ status: "reverted" }));
  assert.equal(s.success, false);
  assert.equal(s.transaction, "0xhash");
});

test("a garbage signature is unrecoverable, not a crash", async () => {
  const v = await verifyPermit2(n, asset, await signed({}, "0xdead"), req, clients());
  assert.equal(v.isValid, false);
});


test("a contract payer (ERC-6551 account, Safe) is accepted when the chain says its 1271 check passes", async () => {
  // The signature comes from a DIFFERENT key than the payer address: an EOA path would reject it,
  // a contract-wallet path asks the chain. verifyHash is viem's EOA + ERC-1271 + ERC-6492 oracle.
  const contractPayer = getAddress("0x" + "a3".repeat(20));
  const payload = await signed({ from: contractPayer }); // signed by the EOA key, claimed by a contract address
  const seen = [];
  const c = clients();
  c.pc.verifyHash = async ({ address, hash, signature }) => { seen.push([address, hash, signature]); return address === contractPayer; };
  const v = await verifyPermit2(n, asset, payload, req, c);
  assert.equal(v.isValid, true, v.invalidReason);
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], contractPayer);
  c.pc.verifyHash = async () => false;
  const bad = await verifyPermit2(n, asset, payload, req, c);
  assert.equal(bad.isValid, false);
  assert.match(bad.invalidReason, /signature does not match payer/);
});
