/**
 * ERC-1271 namespace check from x402-tokens commits b85dfba and d7c5f70
 * (2026-09-19, mac2 ~/oz/x402-tokens). The message format is the one already
 * on that repo's main: `openzoo-namespace:<namespace>:<timestamp>`.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";

export function namespaceMessage(namespace, timestamp) {
  return `openzoo-namespace:${namespace}:${timestamp}`;
}

function bytesToHex(b) {
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** EIP-191 digest of the namespace message, as bytes32 hex. */
export function evmNamespaceDigest(message) {
  const messageBytes = new TextEncoder().encode(message);
  const prefixed = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${messageBytes.length}`);
  return "0x" + bytesToHex(keccak_256(new Uint8Array([...prefixed, ...messageBytes])));
}

export function precheckSignedNamespace(h, windowMs) {
  if (!h.namespace.trim()) return { ok: false, reason: "empty namespace" };
  if (h.namespace.includes(":")) return { ok: false, reason: "namespace must not contain ':'" };
  if (!h.signature || !h.signer || !h.timestamp) return { ok: false, reason: "missing namespace signature headers" };
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: "bad timestamp" };
  const now = Date.now();
  if (ts > now + 30_000) return { ok: false, reason: "namespace timestamp is in the future" };
  if (now - ts > windowMs) return { ok: false, reason: "namespace signature expired" };
  return { ok: true, message: namespaceMessage(h.namespace, h.timestamp) };
}

/** eip155:<id> or "evm" → chain id (undefined for solana / unknown). */
export function evmChainIdOf(chain, fallback) {
  if (!chain || chain === "evm") return fallback;
  const m = /^eip155:(\d+)$/.exec(chain);
  return m ? Number(m[1]) : undefined;
}

const ERC1271_MAGIC = "0x1626ba7e";

/**
 * Verify a namespace claim whose signer is a contract, via ERC-1271 over the
 * EIP-191 digest of the same message an EOA would sign. `ethCall` is injected
 * so this stays free of RPC.
 */
export async function verifySignedNamespace1271(h, windowMs, ethCall) {
  const pre = precheckSignedNamespace(h, windowMs);
  if (!pre.ok || !pre.message) return pre;
  const signer = h.signer;
  if (!/^0x[0-9a-fA-F]{40}$/.test(signer)) return { ok: false, reason: "1271 signer must be an EVM address" };
  const sigHex = h.signature.startsWith("0x") ? h.signature.slice(2) : h.signature;
  if (sigHex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(sigHex)) return { ok: false, reason: "bad signature hex" };
  const digest = evmNamespaceDigest(pre.message).slice(2);
  const len = (sigHex.length / 2).toString(16).padStart(64, "0");
  const padded = sigHex + "0".repeat((64 - (sigHex.length % 64)) % 64);
  const data = ERC1271_MAGIC + digest + "0".repeat(62) + "40" + len + padded;
  let out;
  try {
    out = await ethCall(signer, data);
  } catch (e) {
    return { ok: false, reason: `1271 call failed: ${e.message.slice(0, 80)}` };
  }
  if (typeof out !== "string" || !out.toLowerCase().startsWith(ERC1271_MAGIC)) {
    return { ok: false, reason: "contract signer rejected the namespace signature" };
  }
  return { ok: true, signer, chain: "evm" };
}
