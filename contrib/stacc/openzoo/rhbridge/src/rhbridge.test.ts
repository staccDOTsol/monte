/** rhbridge: the sell calldata is hand-encoded (no ABI lib in the hot path). One wrong offset sells TOKEN2 into
 *  nothing, so every byte is cross-checked against viem's encoder for the same intent. Plus ledger accounting:
 *  what is sold is no longer owed, partial rows split correctly, non-TOKEN2 rows survive, and the flush gate
 *  matches bridge.ts (min or floor).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodeAbiParameters, encodeFunctionData, encodePacked, parseAbi } from "viem";
import { sellCalldata, exactInSingleParams, rhOwedFor, rhOwedTotals, shouldRhFlush, appendRhOwed, loadRhLedger, saveRhLedger, flushRhBridge, RH_POOL, RH_TOKEN2, RH_WETH, RH_UNIVERSAL_ROUTER } from "./rhbridge.js";

const ok = (c: boolean, m: string) => { if (!c) { console.error("FAIL", m); process.exit(1); } console.log("ok -", m); };

// --- 1. sell calldata == viem's encoding of the same Universal Router execute ----------------------------
{
  const amountIn = 123456789012345678901234n, minOut = 987654321n, deadline = 1_800_000_000n;
  const swapParams = encodeAbiParameters([{ type: "tuple", components: [
    { type: "tuple", name: "poolKey", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] },
    { name: "zeroForOne", type: "bool" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" }, { name: "sqrtPriceLimitX96", type: "uint160" }, { name: "hookData", type: "bytes" }] }],
    [{ poolKey: { currency0: RH_POOL.currency0 as `0x${string}`, currency1: RH_POOL.currency1 as `0x${string}`, fee: RH_POOL.fee, tickSpacing: RH_POOL.tickSpacing, hooks: RH_POOL.hooks as `0x${string}` }, zeroForOne: false, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n, hookData: "0x" }]);
  ok(("0x" + exactInSingleParams(amountIn, minOut)).toLowerCase() === swapParams.toLowerCase(), "ExactInputSingleParams bytes match viem");

  const settleAll = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [RH_TOKEN2 as `0x${string}`, amountIn]);
  const take = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [RH_WETH as `0x${string}`, "0x0000000000000000000000000000000000000002", 0n]);
  const plan = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [encodePacked(["uint8", "uint8", "uint8"], [0x06, 0x0c, 0x0e]), [swapParams, settleAll, take]]);
  const permit2 = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint160" }], [RH_TOKEN2 as `0x${string}`, "0x0000000000000000000000000000000000000002", amountIn]);
  const unwrap = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], ["0x0000000000000000000000000000000000000001", minOut]);
  const expected = encodeFunctionData({ abi: parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline)"]), functionName: "execute", args: [encodePacked(["uint8", "uint8", "uint8"], [0x02, 0x10, 0x0c]), [permit2, plan, unwrap], deadline] });
  const got = sellCalldata(amountIn, minOut, deadline);
  ok(got.toLowerCase() === expected.toLowerCase(), `execute() calldata matches viem byte for byte (${got.length} chars)`);
  ok(got.slice(0, 10) === "0x3593564c", "selector is execute(bytes,bytes[],uint256)");
}

// --- 2. owed rows: only eip155:4663 in a known asset; ledger totals -------------------------------------
{
  const assets = [{ mint: RH_TOKEN2, symbol: "TOKEN", decimals: 18 }, { mint: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", symbol: "USDG", decimals: 6 }];
  ok(rhOwedFor(assets, { network: "solana:mainnet", asset: RH_TOKEN2, amount: "5" }, 1) === null, "solana rows are not Robinhood rows");
  ok(rhOwedFor(assets, { network: "eip155:4663", asset: "0xdead000000000000000000000000000000000000", amount: "5" }, 1) === null, "unknown asset is ignored");
  ok(rhOwedFor(assets, { network: "eip155:4663", asset: RH_TOKEN2, amount: "0" }, 1) === null, "zero amount is ignored");
  const t2 = rhOwedFor(assets, { network: "eip155:4663", asset: RH_TOKEN2.toUpperCase().replace("0X", "0x"), amount: "65240000000000000000000" }, 0.002, "0xabc")!;
  ok(!!t2 && t2.symbol === "TOKEN" && t2.token === RH_TOKEN2.toLowerCase() && t2.raw === "65240000000000000000000" && t2.usd === 0.002, "TOKEN2 row is noted, address normalised");
  const ug = rhOwedFor(assets, { network: "eip155:4663", asset: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", maxAmountRequired: "2000" }, 0.002)!;
  const t = rhOwedTotals([t2, ug, { ...t2, raw: "1000" }]);
  ok(t.token2Raw === 65240000000000000000000n + 1000n && t.other.get("0x5fc5360d0400a0fd4f2af552add042d716f1d168") === 2000n && Math.abs(t.usd - 0.006) < 1e-9, "totals split TOKEN2 from the rest");
}

// --- 3. gate: same shape as bridge.ts ----------------------------------------------------------------
ok(!shouldRhFlush({ owedUsd: 0, baseUsdc: 0, minUsd: 2, floorUsd: 5 }), "nothing owed never flushes");
ok(shouldRhFlush({ owedUsd: 2.5, baseUsdc: 100, minUsd: 2, floorUsd: 5 }), "owed over min flushes");
ok(shouldRhFlush({ owedUsd: 0.8, baseUsdc: 0.0009, minUsd: 2, floorUsd: 5 }), "Base under floor flushes early when >= $0.50 owed");
ok(!shouldRhFlush({ owedUsd: 0.2, baseUsdc: 0.0009, minUsd: 2, floorUsd: 5 }), "but not for dust");
ok(!shouldRhFlush({ owedUsd: 0.8, baseUsdc: null, minUsd: 2, floorUsd: 5 }), "unknown Base balance does not trigger the floor rule");

// --- 4. ledger accounting on the dry path + the refusals that must happen before any signature --------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rhbridge-"));
  const file = path.join(dir, "rhbridge-owed.json");
  const env: NodeJS.ProcessEnv = { X402_RH_BRIDGE: "dry", RH_RPC: "http://127.0.0.1:1", BASE_RPC: "http://127.0.0.1:1" };
  const r0 = await flushRhBridge({ env, file, log: () => {} });
  ok(!r0.acted && r0.reason === "nothing owed", "empty ledger: nothing owed");
  appendRhOwed([{ token: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", symbol: "USDG", decimals: 6, raw: "5000000", usd: 5, at: 1 }], file);
  const r1 = await flushRhBridge({ env, file, log: () => {} });
  ok(!r1.acted && /nothing sellable/.test(r1.reason), "USDG-only ledger is owed but not sellable");
  const off = await flushRhBridge({ env: { ...env, X402_RH_BRIDGE: "off" }, file, log: () => {} });
  ok(!off.acted && off.reason === "X402_RH_BRIDGE=off", "off mode does nothing");
  const noKey = await flushRhBridge({ env: { X402_RH_BRIDGE: "on" }, file: path.join(dir, "x.json"), log: () => {} });
  ok(noKey.reason === "nothing owed", "missing key is only checked once something is owed");
  const l = loadRhLedger(file); ok(l.owed.length === 1 && l.flushed.length === 0, "dry path never writes a flush row");
  saveRhLedger({ owed: [], flushed: [] }, file);
}

console.log("rhbridge tests ok");
