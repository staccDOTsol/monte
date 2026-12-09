import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AmountError, bpsCeil, formatUnits, parseBaseUnits, U64_MAX } from "../src/core/amount.js";
import { attestationReportData } from "../src/core/attestation.js";
import { parseRawTx } from "../src/core/btc/tx.js";
import { factoryAbi, requiredFactoryAbi, requiredTokenAbi, tokenAbi } from "../src/core/evm/abi.js";
import { abiMismatches, checkContractsAbi, loadExternalAbi } from "../src/core/evm/abiCheck.js";
import { canonicalJson, parseJsonBig, stringifyJsonBig } from "../src/core/json.js";
import { RlnClient, RlnError, RlnTransportError } from "../src/core/rln/client.js";

describe("bigint JSON for RLN", () => {
  it("parses u64 values above 2^53 exactly and writes bigints as raw numbers", () => {
    const v = parseJsonBig('{"channel_asset_max_amount": 18446744073709551615, "fee_rate": 9.3, "n": 1}') as Record<string, unknown>;
    expect(v.channel_asset_max_amount).toBe(18446744073709551615n);
    expect(v.fee_rate).toBe(9.3);
    expect(v.n).toBe(1n);
    expect(stringifyJsonBig({ amount: U64_MAX, list: [1n, 2] })).toBe('{"amount":18446744073709551615,"list":[1,2]}');
  });

  it("canonical JSON sorts keys and has no whitespace", () => {
    expect(canonicalJson({ b: 1, a: { d: 2n, c: [true, null] } })).toBe('{"a":{"c":[true,null],"d":"2"},"b":1}');
  });
});

describe("amounts are bigint base units only", () => {
  it("parses strict integers and rejects everything else", () => {
    expect(parseBaseUnits("1000")).toBe(1000n);
    expect(parseBaseUnits(42)).toBe(42n);
    expect(parseBaseUnits("18446744073709551615")).toBe(U64_MAX);
    for (const bad of ["0", "-1", "1.5", "1e3", "01", "", " ", "0x10", 1.5, 2 ** 60, null, undefined, "18446744073709551616"]) {
      expect(() => parseBaseUnits(bad)).toThrow(AmountError);
    }
  });

  it("fees round up and display never rounds", () => {
    expect(bpsCeil(1n, 10n)).toBe(1n);
    expect(bpsCeil(10_000n, 10n)).toBe(10n);
    expect(bpsCeil(10_001n, 10n)).toBe(11n);
    expect(formatUnits(123_456_789n, 8)).toBe("1.23456789");
    expect(formatUnits(100_000_000n, 8)).toBe("1");
  });
});

describe("raw transaction parsing (self-authenticating txid)", () => {
  const GENESIS =
    "01000000010000000000000000000000000000000000000000000000000000000000000000ffffffff4d04ffff001d0104455468652054696d65732030332f4a616e2f32303039204368616e63656c6c6f72206f6e206272696e6b206f66207365636f6e64206261696c6f757420666f722062616e6b73ffffffff0100f2052a01000000434104678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5fac00000000";

  it("computes the genesis coinbase txid and output value", () => {
    const tx = parseRawTx(GENESIS);
    expect(tx.txid).toBe("4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b");
    expect(tx.outputs).toHaveLength(1);
    expect(tx.outputs[0]!.value).toBe(5_000_000_000n);
  });

  it("ignores witness data for the txid (segwit serialization of the same tx)", () => {
    const version = GENESIS.slice(0, 8);
    const body = GENESIS.slice(8, GENESIS.length - 8);
    const locktime = GENESIS.slice(-8);
    const witness = "02" + "03aabbcc" + "0411223344"; // one input: 2 items
    const segwit = version + "0001" + body + witness + locktime;
    const tx = parseRawTx(segwit);
    expect(tx.txid).toBe("4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b");
  });

  it("rejects truncated or padded transactions", () => {
    expect(() => parseRawTx(GENESIS.slice(0, -2))).toThrow();
    expect(() => parseRawTx(`${GENESIS}00`)).toThrow();
  });
});

describe("attestation report_data", () => {
  it("is sha256 of the canonical fields, zero padded to 64 bytes", () => {
    const fields = { evm_bridge_address: "0x1111111111111111111111111111111111111111", rln_node_pubkey: "03ab", factory: "0x00000000000000000000000000000000000000Fa", chain_id: 84532, code_version: "0.1.0" };
    const rd = attestationReportData(fields);
    expect(rd.canonical).toBe('{"chain_id":84532,"code_version":"0.1.0","evm_bridge_address":"0x1111111111111111111111111111111111111111","factory":"0x00000000000000000000000000000000000000Fa","rln_node_pubkey":"03ab"}');
    expect(rd.reportData).toHaveLength(64);
    expect(Buffer.from(rd.reportData.subarray(32)).every((b) => b === 0)).toBe(true);
    expect(`0x${Buffer.from(rd.reportData.subarray(0, 32)).toString("hex")}`).toBe(rd.sha256);
  });
});

describe("RLN client", () => {
  it("sends bigints as JSON numbers, parses bigints, sets the bearer token, maps errors", async () => {
    const seen: Array<{ url: string; body?: string; auth?: string | null }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, body: init.body as string | undefined, auth: new Headers(init.headers).get("authorization") });
      if (url.endsWith("/sendbtc")) return new Response('{"error":"Not enough funds","code":403,"name":"InsufficientFunds"}', { status: 403 });
      if (url.endsWith("/assetbalance")) return new Response('{"settled":18446744073709551615,"future":1,"spendable":1,"offchain_outbound":0,"offchain_inbound":0}');
      return new Response("{}");
    }) as unknown as typeof fetch;
    const c = new RlnClient({ baseUrl: "http://rln:3001/", token: "biscuit", fetchImpl });
    const bal = await c.assetbalance({ asset_id: "rgb:x" });
    expect(bal.settled).toBe(18446744073709551615n);
    await expect(c.sendbtc({ amount: 18446744073709551615n, address: "a", fee_rate: 1, skip_sync: false })).rejects.toMatchObject({ rlnName: "InsufficientFunds", status: 403 });
    expect(seen[1]!.body).toBe('{"amount":18446744073709551615,"address":"a","fee_rate":1,"skip_sync":false}');
    expect(seen[0]!.auth).toBe("Bearer biscuit");
    expect(seen[0]!.url).toBe("http://rln:3001/assetbalance");
    const down = new RlnClient({ baseUrl: "http://rln", fetchImpl: (async () => Promise.reject(new Error("ECONNREFUSED"))) as unknown as typeof fetch });
    await expect(down.nodeinfo()).rejects.toBeInstanceOf(RlnTransportError);
    expect(new RlnError(403, "LockedNode", "x", "/p").message).toContain("LockedNode");
  });
});

describe("contract ABI drift", () => {
  const contractsDir = join(import.meta.dirname, "..", "..", "contracts");
  const haveArtifacts = existsSync(join(contractsDir, "out", "RGB402Factory.sol")) || existsSync(join(contractsDir, "abi", "RGB402Factory.json"));

  it.skipIf(!haveArtifacts)("local typed ABIs match the compiled/exported contract ABIs", () => {
    const res = checkContractsAbi(contractsDir);
    expect(res.checked).toEqual(["RGB402Factory", "RGB402Token"]);
    expect(res.problems).toEqual([]);
    expect(loadExternalAbi(contractsDir, "RGB402Token")).toEqual(tokenAbi); // generated file is in sync with contracts/abi
  });

  it("the imported (generated) ABIs provide every signature the bridge requires", () => {
    expect(abiMismatches(requiredFactoryAbi, factoryAbi)).toEqual([]);
    expect(abiMismatches(requiredTokenAbi, tokenAbi)).toEqual([]);
  });

  it("detects a changed event signature", () => {
    const external = requiredFactoryAbi.map((e) => (e.type === "event" && e.name === "TokenDeployed" ? { ...e, inputs: e.inputs.map((i) => ({ ...i, indexed: false })) } : e));
    expect(abiMismatches(requiredFactoryAbi, external)).toEqual(["event TokenDeployed(bytes32 indexed,string,address indexed)"]);
  });
});

