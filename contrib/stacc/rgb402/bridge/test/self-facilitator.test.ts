import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { encodeAbiParameters, getAddress, keccak256, parseEventLogs, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { Store } from "../src/core/db/store.js";
import { tokenAbi } from "../src/core/evm/abi.js";
import { transferWithAuthorizationTypes, verifyEip3009Offline } from "../src/core/evm/eip3009.js";
import type { EvmTxSender } from "../src/core/evm/txSender.js";
import { silentLogger } from "../src/core/log.js";
import { SelfFacilitator } from "../src/core/x402/selfFacilitator.js";
import { BRIDGE, FakeSender, TOKEN_BTC, fakePublicClient } from "./helpers.js";

const CHAIN_ID = 84532;
const NETWORK = "eip155:84532" as const;
const TOKEN_NAME = "Bitcoin";
const payer = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const NOW = BigInt(Math.floor(Date.now() / 1000));

async function signAuth(opts: { value?: bigint; to?: Hex; validBefore?: bigint; validAfter?: bigint; name?: string; version?: string; chainId?: number; token?: Hex; signer?: typeof payer } = {}) {
  const signer = opts.signer ?? payer;
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const authorization = {
    from: payer.address,
    to: opts.to ?? BRIDGE,
    value: (opts.value ?? 1_050n).toString(),
    validAfter: (opts.validAfter ?? 0n).toString(),
    validBefore: (opts.validBefore ?? NOW + 300n).toString(),
    nonce,
  };
  const signature = await signer.signTypedData({
    domain: { name: opts.name ?? TOKEN_NAME, version: opts.version ?? "1", chainId: opts.chainId ?? CHAIN_ID, verifyingContract: opts.token ?? TOKEN_BTC },
    types: transferWithAuthorizationTypes,
    primaryType: "TransferWithAuthorization",
    message: {
      from: getAddress(authorization.from),
      to: getAddress(authorization.to),
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
      nonce,
    },
  });
  return { signature, authorization };
}

const domain = { name: TOKEN_NAME, version: "1", chainId: CHAIN_ID, verifyingContract: TOKEN_BTC };
const verify = (payload: unknown, amount = 1_050n) => verifyEip3009Offline({ payload, domain, payTo: BRIDGE, amount, nowSec: NOW, minValiditySec: 30n });

describe("EIP-3009 typed data", () => {
  it("matches the USDC / RGB402Token TRANSFER_WITH_AUTHORIZATION_TYPEHASH", () => {
    const typeString = `TransferWithAuthorization(${transferWithAuthorizationTypes.TransferWithAuthorization.map((f) => `${f.type} ${f.name}`).join(",")})`;
    expect(keccak256(toHex(typeString))).toBe("0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267");
  });
});

describe("self-facilitator: offline EIP-3009 signature verification (real viem signatures)", () => {
  it("accepts a correctly signed authorization", async () => {
    const res = await verify(await signAuth());
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.auth.from).toBe(payer.address);
  });

  it("rejects a signature by someone other than `from`", async () => {
    expect(await verify(await signAuth({ signer: stranger }))).toMatchObject({ ok: false, reason: "invalid_signature" });
  });

  it("rejects a tampered value (signature no longer matches)", async () => {
    const p = await signAuth();
    p.authorization.value = "1051";
    expect(await verify(p, 1_051n)).toMatchObject({ ok: false, reason: "invalid_signature" });
  });

  it("rejects signatures over the wrong EIP-712 domain (name, version, chain, contract)", async () => {
    for (const bad of [{ name: "USDC" }, { version: "2" }, { chainId: 8453 }, { token: "0x3333333333333333333333333333333333333333" as Hex }]) {
      expect(await verify(await signAuth(bad))).toMatchObject({ ok: false, reason: "invalid_signature" });
    }
  });

  it("checks payee, exact amount and validity window", async () => {
    expect(await verify(await signAuth({ to: "0x4444444444444444444444444444444444444444" }))).toMatchObject({ reason: "recipient_mismatch" });
    expect(await verify(await signAuth({ value: 1_049n }))).toMatchObject({ reason: "amount_mismatch" });
    expect(await verify(await signAuth({ validBefore: NOW - 1n }))).toMatchObject({ reason: "authorization_expired" });
    expect(await verify(await signAuth({ validBefore: NOW + 10n }))).toMatchObject({ reason: "authorization_validity_too_short" });
    expect(await verify(await signAuth({ validAfter: NOW + 100n }))).toMatchObject({ reason: "authorization_not_yet_valid" });
  });

  it("rejects malformed payloads", async () => {
    const p = await signAuth();
    expect(await verify({ ...p, signature: "0x1234" })).toMatchObject({ ok: false });
    expect(await verify({ signature: p.signature, authorization: { ...p.authorization, nonce: "0x12" } })).toMatchObject({ reason: "invalid_payload" });
    expect(await verify(null)).toMatchObject({ reason: "invalid_payload" });
  });
});

function requirements(over: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return { scheme: "exact", network: NETWORK, asset: TOKEN_BTC, amount: "1050", payTo: BRIDGE, maxTimeoutSeconds: 300, extra: { name: TOKEN_NAME, version: "1" }, ...over };
}

function facilitator(state: { balance?: bigint; used?: boolean; sender?: FakeSender } = {}) {
  const sender = state.sender ?? new FakeSender();
  const store = new Store(":memory:");
  const f = new SelfFacilitator({
    network: NETWORK,
    chainId: CHAIN_ID,
    bridge: BRIDGE,
    store,
    sender: sender as unknown as EvmTxSender,
    publicClient: fakePublicClient({
      read: (fn) => {
        if (fn === "balanceOf") return state.balance ?? 10_000n;
        if (fn === "authorizationState") return state.used ?? false;
        throw new Error(fn);
      },
    }),
    resolveAsset: (a) => (a.toLowerCase() === TOKEN_BTC.toLowerCase() ? { address: TOKEN_BTC, name: TOKEN_NAME, version: "1", decimals: 8, rgbAssetId: "btc", symbol: "BTC" } : undefined),
    minValiditySec: 30,
    leaseGuard: () => {},
    log: silentLogger,
  });
  return { f, sender, store };
}

async function payload(over: Parameters<typeof signAuth>[0] = {}): Promise<PaymentPayload> {
  return { x402Version: 2, accepted: requirements(), payload: (await signAuth(over)) as unknown as Record<string, unknown> };
}

describe("SelfFacilitator (x402 FacilitatorClient)", () => {
  it("verify: valid payment passes; on-chain balance and nonce are checked", async () => {
    const p = await payload();
    expect(await facilitator().f.verify(p, requirements())).toEqual({ isValid: true, payer: payer.address });
    expect(await facilitator({ balance: 1n }).f.verify(p, requirements())).toMatchObject({ isValid: false, invalidReason: "insufficient_funds" });
    expect(await facilitator({ used: true }).f.verify(p, requirements())).toMatchObject({ isValid: false, invalidReason: "nonce_already_used" });
  });

  it("verify: refuses unknown assets, other payees, wrong domain extra and other networks", async () => {
    const p = await payload();
    const { f } = facilitator();
    expect(await f.verify(p, requirements({ asset: "0x5555555555555555555555555555555555555555" }))).toMatchObject({ invalidReason: "unsupported_asset" });
    expect(await f.verify(p, requirements({ payTo: "0x4444444444444444444444444444444444444444" }))).toMatchObject({ invalidReason: "pay_to_not_bridge" });
    expect(await f.verify(p, requirements({ extra: { name: "USDC", version: "2" } }))).toMatchObject({ invalidReason: "eip712_domain_mismatch" });
    expect(await f.verify(p, requirements({ network: "eip155:8453" }))).toMatchObject({ invalidReason: "network_mismatch" });
  });

  it("settle: submits transferWithAuthorization once and replays the recorded result", async () => {
    const sender = new FakeSender();
    // make the fake receipt carry the Transfer event the facilitator checks for
    sender.send = async function (key: string, call: { to: string; data: string }) {
      this.sent.push({ key, to: call.to, data: call.data });
      const transferTopic = keccak256(toHex("Transfer(address,address,uint256)"));
      const pad = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
      const receipt = {
        status: "success",
        transactionHash: `0x${"ab".repeat(32)}`,
        blockNumber: 5n,
        logs: [{ address: TOKEN_BTC, topics: [transferTopic, pad(payer.address), pad(BRIDGE)], data: encodeAbiParameters([{ type: "uint256" }], [1050n]), blockNumber: 5n, transactionHash: `0x${"ab".repeat(32)}`, logIndex: 0, blockHash: `0x${"00".repeat(32)}`, transactionIndex: 0, removed: false }],
      };
      expect(parseEventLogs({ abi: tokenAbi, eventName: "Transfer", logs: receipt.logs as never })).toHaveLength(1);
      return { hash: receipt.transactionHash as Hex, status: "success", blockNumber: 5n, receipt } as never;
    };
    const { f, store } = facilitator({ sender });
    const p = await payload();
    const first = await f.settle(p, requirements());
    expect(first).toMatchObject({ success: true, network: NETWORK, payer: payer.address, amount: "1050" });
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]!.to).toBe(TOKEN_BTC);
    expect(sender.sent[0]!.data.startsWith("0xe3ee160e")).toBe(true); // transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)

    const second = await f.settle(p, requirements());
    expect(second.transaction).toBe(first.transaction);
    expect(sender.sent).toHaveLength(1);
    expect([...store.db.prepare("SELECT status FROM x402_settlements").all()]).toEqual([{ status: "settled" }]);
  });

  it("settle: refuses when the receipt lacks the expected Transfer", async () => {
    const { f } = facilitator();
    const res = await f.settle(await payload(), requirements());
    expect(res).toMatchObject({ success: false, errorReason: "transfer_event_mismatch" });
  });
});

