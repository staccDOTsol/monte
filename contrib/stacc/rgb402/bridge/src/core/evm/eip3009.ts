import { getAddress, isAddress, isAddressEqual, isHex, parseSignature, recoverTypedDataAddress, type Address, type Hex } from "viem";

/** EIP-3009 TransferWithAuthorization typed data, identical to USDC / FiatToken v2.2. */
export const transferWithAuthorizationTypes = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

/** x402 v2 `exact` EVM payload (EIP-3009 asset transfer method). Values are decimal strings. */
export interface ExactEvmAuthorization {
  from: string;
  to: string;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: string;
}
export interface ExactEvmPayload {
  signature: string;
  authorization: ExactEvmAuthorization;
}

export interface Eip712TokenDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: Address;
}

export interface ParsedAuthorization {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
  signature: Hex;
}

export type Eip3009Invalid =
  | "invalid_payload"
  | "invalid_signature"
  | "recipient_mismatch"
  | "amount_mismatch"
  | "authorization_not_yet_valid"
  | "authorization_expired"
  | "authorization_validity_too_short";

const UINT_RE = /^(0|[1-9]\d{0,77})$/;

/** Structural validation of an untrusted x402 exact EVM payload. */
export function parseExactEvmPayload(payload: unknown): ParsedAuthorization | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const p = payload as Partial<ExactEvmPayload>;
  const a = p.authorization as Partial<ExactEvmAuthorization> | undefined;
  if (!a || typeof p.signature !== "string" || !isHex(p.signature)) return undefined;
  for (const k of ["value", "validAfter", "validBefore"] as const) if (typeof a[k] !== "string" || !UINT_RE.test(a[k]!)) return undefined;
  if (typeof a.from !== "string" || !isAddress(a.from, { strict: false })) return undefined;
  if (typeof a.to !== "string" || !isAddress(a.to, { strict: false })) return undefined;
  if (typeof a.nonce !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(a.nonce)) return undefined;
  return {
    from: getAddress(a.from),
    to: getAddress(a.to),
    value: BigInt(a.value!),
    validAfter: BigInt(a.validAfter!),
    validBefore: BigInt(a.validBefore!),
    nonce: a.nonce.toLowerCase() as Hex,
    signature: p.signature as Hex,
  };
}

/** Recover the EOA that signed the authorization (ECDSA only; 65-byte signatures). */
export async function recoverAuthorizationSigner(domain: Eip712TokenDomain, auth: ParsedAuthorization): Promise<Address | undefined> {
  const sigLen = (auth.signature.length - 2) / 2;
  if (sigLen !== 65) return undefined;
  try {
    parseSignature(auth.signature);
    return await recoverTypedDataAddress({
      domain,
      types: transferWithAuthorizationTypes,
      primaryType: "TransferWithAuthorization",
      message: {
        from: auth.from,
        to: auth.to,
        value: auth.value,
        validAfter: auth.validAfter,
        validBefore: auth.validBefore,
        nonce: auth.nonce,
      },
      signature: auth.signature,
    });
  } catch {
    return undefined;
  }
}

/**
 * Offline checks for an EIP-3009 payment against what the bridge requires: exact amount, payee,
 * validity window, and a signature by `from` over the token's EIP-712 domain. On-chain checks
 * (balance, nonce unused) are done separately by the facilitator.
 */
export async function verifyEip3009Offline(input: {
  payload: unknown;
  domain: Eip712TokenDomain;
  payTo: Address;
  amount: bigint;
  nowSec: bigint;
  minValiditySec: bigint;
}): Promise<{ ok: true; auth: ParsedAuthorization } | { ok: false; reason: Eip3009Invalid; payer?: Address }> {
  const auth = parseExactEvmPayload(input.payload);
  if (!auth) return { ok: false, reason: "invalid_payload" };
  if (!isAddressEqual(auth.to, input.payTo)) return { ok: false, reason: "recipient_mismatch", payer: auth.from };
  if (auth.value !== input.amount) return { ok: false, reason: "amount_mismatch", payer: auth.from };
  if (auth.validAfter > input.nowSec) return { ok: false, reason: "authorization_not_yet_valid", payer: auth.from };
  if (auth.validBefore <= input.nowSec) return { ok: false, reason: "authorization_expired", payer: auth.from };
  if (auth.validBefore < input.nowSec + input.minValiditySec) return { ok: false, reason: "authorization_validity_too_short", payer: auth.from };
  const signer = await recoverAuthorizationSigner(input.domain, auth);
  if (!signer || !isAddressEqual(signer, auth.from)) return { ok: false, reason: "invalid_signature", payer: auth.from };
  return { ok: true, auth };
}

