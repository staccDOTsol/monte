/**
 * Permit2 settlement for the exact scheme — the x402 spec's fallback for a
 * token WITHOUT EIP-3009.
 *
 * WHY THIS EXISTS: TOKEN on Robinhood Chain (0xC921…A369) is a plain 18-decimal
 * ERC-20 — no authorizationState, no transferWithAuthorization, no permit. The
 * facilitator's only EVM settle path was transferWithAuthorization, so the
 * "permit2" label its probe already hands out was a label and nothing else:
 * settle reverted. The 08-24 answer (an EIP-3009 wrapper twin the payer must
 * deposit into first) was removed for good reason — nobody runs an approve +
 * deposit into an unaudited vault to buy one API call.
 *
 * Permit2 needs one approve(Permit2) per token per wallet, ever, and then the
 * payer signs a PermitWitnessTransferFrom exactly like the reference
 * @x402/evm client does (verified against @x402/evm 2.25.0, exact/facilitator
 * permit2.ts). Settlement goes through the canonical x402ExactPermit2Proxy,
 * which is deployed on Robinhood Chain at the same address as everywhere else
 * (2,913 bytes at 0x4020…0001, read 2026-09-13). The proxy pulls the permitted
 * amount via Permit2.permitWitnessTransferFrom and forwards it to witness.to,
 * so the recipient is bound INSIDE the signature — the facilitator cannot
 * redirect it, and neither can anyone who replays the call.
 *
 * Wire shape (payload.payload):
 *   { signature, permit2Authorization: { from, permitted: { token, amount },
 *     spender, nonce, deadline, witness: { to, validAfter } } }
 */
import { getAddress, hashTypedData, recoverAddress, parseErc6492Signature } from "viem";

export const PERMIT2_ADDRESS = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
export const EXACT_PERMIT2_PROXY = "0x402085c248EeA27D92E8b30b2C58ed07f9E20001";

export const PERMIT2_WITNESS_TYPES = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "Witness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Witness: [
    { name: "to", type: "address" },
    { name: "validAfter", type: "uint256" },
  ],
};

const PERMIT_TRANSFER_FROM = {
  name: "permit", type: "tuple",
  components: [
    { name: "permitted", type: "tuple", components: [{ name: "token", type: "address" }, { name: "amount", type: "uint256" }] },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

export const EXACT_PERMIT2_PROXY_ABI = [
  { type: "function", name: "PERMIT2", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  {
    type: "function", name: "settle", stateMutability: "nonpayable", outputs: [],
    inputs: [
      PERMIT_TRANSFER_FROM,
      { name: "owner", type: "address" },
      { name: "witness", type: "tuple", components: [{ name: "to", type: "address" }, { name: "validAfter", type: "uint256" }] },
      { name: "signature", type: "bytes" },
    ],
  },
];

export const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
];

/** A payload signed for Permit2 rather than EIP-3009. */
export function isPermit2Payload(payload) {
  const inner = payload?.payload ?? payload;
  return !!(inner && typeof inner === "object" && inner.permit2Authorization);
}

/** The EIP-712 digest the payer signed. Domain is Permit2's own, never the token's. */
export function permit2Digest(chainId, a) {
  return hashTypedData({
    domain: { name: "Permit2", chainId, verifyingContract: PERMIT2_ADDRESS },
    types: PERMIT2_WITNESS_TYPES,
    primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: getAddress(a.permitted.token), amount: BigInt(a.permitted.amount) },
      spender: getAddress(a.spender),
      nonce: BigInt(a.nonce),
      deadline: BigInt(a.deadline),
      witness: { to: getAddress(a.witness.to), validAfter: BigInt(a.witness.validAfter) },
    },
  });
}

/** The proxy's settle() args, in ABI order. */
export function settleArgs(a, signature) {
  const { signature: bare } = parseErc6492Signature(signature);
  return [
    {
      permitted: { token: getAddress(a.permitted.token), amount: BigInt(a.permitted.amount) },
      nonce: BigInt(a.nonce),
      deadline: BigInt(a.deadline),
    },
    getAddress(a.from),
    { to: getAddress(a.witness.to), validAfter: BigInt(a.witness.validAfter) },
    bare,
  ];
}

const requiredAmount = (req) => BigInt(req.amount ?? req.maxAmountRequired ?? 0);

async function defaultClients(n) {
  const nets = await import("./networks.js");
  return { pc: nets.publicClientFor(n), wc: () => nets.walletClientFor(n) };
}

/**
 * Everything that can be checked without spending gas, then a simulation of
 * the exact settle call — the proxy and Permit2 enforce nonce, deadline,
 * signature and allowance on-chain, so a simulation that passes is a settle
 * that will land, and one that fails names why.
 */
export async function verifyPermit2(n, asset, payload, req, clients) {
  const inner = payload?.payload ?? payload;
  const a = inner?.permit2Authorization;
  const sig = inner?.signature;
  if (!a || !sig || !a.permitted || !a.witness) return { isValid: false, invalidReason: "malformed permit2 payload" };
  const payer = a.from;
  let want;
  try { want = getAddress(req.asset); } catch { return { isValid: false, invalidReason: "malformed asset address", payer }; }
  if (want !== getAddress(asset.address)) return { isValid: false, invalidReason: "asset mismatch", payer };
  if (getAddress(a.permitted.token) !== want) return { isValid: false, invalidReason: "permit2 token mismatch", payer };
  if (getAddress(a.spender) !== getAddress(EXACT_PERMIT2_PROXY)) return { isValid: false, invalidReason: "permit2 spender is not the x402 exact proxy", payer };
  if (getAddress(a.witness.to) !== getAddress(req.payTo)) return { isValid: false, invalidReason: "payTo mismatch", payer };
  const now = Math.floor(Date.now() / 1000);
  if (BigInt(a.deadline) < BigInt(now + 6)) return { isValid: false, invalidReason: "permit2 deadline expired", payer };
  if (BigInt(a.witness.validAfter) > BigInt(now)) return { isValid: false, invalidReason: "permit2 not yet valid", payer };
  const amount = BigInt(a.permitted.amount);
  if (amount < requiredAmount(req)) return { isValid: false, invalidReason: "amount below required", payer };

  const chainId = Number(String(n.caip2).split(":")[1]);
  const { pc, wc } = clients ?? await defaultClients(n);
  // The payer may be a contract wallet (an ERC-6551 token-bound account, a Safe, a 7702-delegated EOA).
  // Permit2 itself accepts those through ERC-1271, so the pre-check must too: viem's verifyHash runs
  // ecrecover for a plain EOA and isValidSignature (plus ERC-6492 for counterfactual wallets) otherwise.
  // Test doubles without verifyHash keep the offline ecrecover path.
  const digest = permit2Digest(chainId, a);
  let signerOk = false;
  try {
    if (typeof pc?.verifyHash === "function") {
      signerOk = await pc.verifyHash({ address: getAddress(payer), hash: digest, signature: sig });
    } else {
      const { signature: bare } = parseErc6492Signature(sig);
      signerOk = getAddress(await recoverAddress({ hash: digest, signature: bare })) === getAddress(payer);
    }
  } catch {
    return { isValid: false, invalidReason: "unrecoverable signature", payer };
  }
  if (!signerOk) return { isValid: false, invalidReason: "signature does not match payer", payer };

  let balance;
  try {
    balance = await pc.readContract({ address: want, abi: ERC20_ABI, functionName: "balanceOf", args: [getAddress(payer)] });
    if (balance < amount) {
      return { isValid: false, invalidReason: `payer balance insufficient: ${payer} holds ${balance} of ${amount} ${asset.symbol}`, payer, balance: String(balance) };
    }
    const allowance = await pc.readContract({ address: want, abi: ERC20_ABI, functionName: "allowance", args: [getAddress(payer), PERMIT2_ADDRESS] });
    if (allowance < amount) {
      // The one step Permit2 asks of a wallet, once per token: approve(Permit2).
      return { isValid: false, invalidReason: `permit2 allowance required: approve ${PERMIT2_ADDRESS} on ${want} (${payer} allows ${allowance} of ${amount})`, payer, balance: String(balance) };
    }
  } catch (e) {
    return { isValid: false, invalidReason: `balance read failed: ${String(e?.message ?? e).slice(0, 120)}`, payer };
  }
  try {
    let account;
    try { account = wc?.().account; } catch { /* verify never needs the key; simulate unsigned */ }
    await pc.simulateContract({
      address: EXACT_PERMIT2_PROXY, abi: EXACT_PERMIT2_PROXY_ABI, functionName: "settle",
      args: settleArgs(a, sig), ...(account ? { account } : {}),
    });
  } catch (e) {
    // Permit2 reverts InvalidNonce on a spent nonce and InvalidSigner on a
    // bad signature; the proxy adds PaymentTooEarly / InvalidDestination.
    const why = String(e?.shortMessage ?? e?.message ?? e).replace(/\s+/g, " ").slice(0, 160);
    return { isValid: false, invalidReason: `permit2 settle would revert: ${why}`, payer, balance: String(balance) };
  }
  return { isValid: true, payer, balance: String(balance) };
}

export async function settlePermit2(n, asset, payload, req, clients) {
  const c = clients ?? await defaultClients(n);
  const pre = await verifyPermit2(n, asset, payload, req, c);
  if (!pre.isValid) return { success: false, errorReason: pre.invalidReason, network: n.caip2, payer: pre.payer };
  const inner = payload?.payload ?? payload;
  const a = inner.permit2Authorization;
  try {
    const wc = c.wc();
    if (!wc.account) return { success: false, errorReason: "no signer account", network: n.caip2, payer: pre.payer };
    const hash = await wc.writeContract({
      address: EXACT_PERMIT2_PROXY, abi: EXACT_PERMIT2_PROXY_ABI, functionName: "settle",
      args: settleArgs(a, inner.signature), chain: wc.chain, account: wc.account,
    });
    const receipt = await c.pc.waitForTransactionReceipt({ hash, confirmations: n.confirmations ?? 2 });
    if (receipt.status !== "success") return { success: false, errorReason: "permit2 settle reverted on chain", transaction: hash, network: n.caip2, payer: pre.payer };
    return { success: true, transaction: hash, network: n.caip2, payer: pre.payer };
  } catch (e) {
    return { success: false, errorReason: String(e?.shortMessage ?? e?.message ?? e).slice(0, 200), network: n.caip2, payer: pre.payer };
  }
}
