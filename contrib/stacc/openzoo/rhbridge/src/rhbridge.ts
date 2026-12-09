/**
 * ROBINHOOD REVENUE, BRIDGED TO WHERE INFERENCE IS BOUGHT.
 *
 * Squares (and any Robinhood payer) settle in TOKEN2 on Robinhood Chain. Doors are paid in USDC on Base by the
 * operator wallet. Until this file, TOKEN2 revenue piled up on Robinhood (1.37M TOKEN2 in the payee on 2026-09-20)
 * while the Base payer sat at $0.0009 and every Square call failed `payer_underfunded`: a house problem shown to
 * the customer. bridge.ts only knew the Solana leg; `owedFor` returned null for eip155 rails.
 *
 * Mechanics (mirrors bridge.ts, separate ledger so the two never mix assets):
 *   1. Every settled Robinhood payment is NOTED as owed (`noteRhOwed`) in /data/rhbridge-owed.json.
 *   2. A flush SELLS owed TOKEN2 for ETH on the TOKEN2/WETH Uniswap v4 pool (the same pool Squares buy from,
 *      through the same Universal Router; WETH is unwrapped in the router), then asks relay.link for a
 *      Robinhood ETH -> Base USDC quote and executes its steps. Measured 2026-09-20: 0.001 ETH -> 2.59 USDC,
 *      relayer fee 0.0000117 ETH, ~2s. So per-flush cost is small and flushes can be frequent.
 *   3. Gas: the operator keeps X402_RH_GAS_RESERVE_ETH (default 0.0003) on Robinhood and never sells below
 *      X402_RH_MIN_USD (default $2). Flush when owed >= min, or sooner when Base USDC < X402_BASE_FLOOR_USD.
 *
 * X402_RH_BRIDGE = off | dry (default) | on. `dry` logs the plan and moves nothing; `on` signs with
 * X402_OPERATOR_PK (the EVM payee, so what it sells is what it was paid).
 */
import fs from "node:fs";
import path from "node:path";
import { addressOf, rpcCall, sendAndWait, selector, word, type TxRequest } from "./evmtx.js";
import { encodeAbiParameters, encodeFunctionData, encodePacked, parseAbi, type Hex } from "viem";
import { baseUsdcBalance, baseFloorUsd, bridgeRecipient, USDC_BASE } from "./bridge.js";

export const RH_CHAIN_ID = 4663;
export const RH_RPC_DEFAULT = "https://rpc.mainnet.chain.robinhood.com";
export const RH_WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
export const RH_TOKEN2 = "0x987a59a076db1ace08c3dcba9032c93cd3691ba3";
export const RH_UNIVERSAL_ROUTER = "0x8876789976decbfcbbbe364623c63652db8c0904";
export const RH_POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
export const RH_STATE_VIEW = "";
/** TOKEN2/WETH pool key: currency0 WETH, currency1 TOKEN2, Bankr/Doppler hook. Same as neons.ts. */
export const RH_POOL = { currency0: RH_WETH, currency1: RH_TOKEN2, fee: 0x800000, tickSpacing: 200, hooks: "0x4e3468951d49f2eea976ed0d6e75ffcb44a9a544" };
const ZERO = "0x0000000000000000000000000000000000000000";
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";

export type RhBridgeMode = "off" | "dry" | "on";
export function rhBridgeMode(env: NodeJS.ProcessEnv = process.env): RhBridgeMode {
  const v = String(env.X402_RH_BRIDGE || "dry").toLowerCase();
  return v === "on" ? "on" : v === "off" ? "off" : "dry";
}
export function rhRpc(env: NodeJS.ProcessEnv = process.env): string { return String(env.RH_RPC || RH_RPC_DEFAULT); }
export function rhMinUsd(env: NodeJS.ProcessEnv = process.env): number { const n = Number(env.X402_RH_MIN_USD || 2); return Number.isFinite(n) && n > 0 ? n : 2; }
export function rhGasReserveWei(env: NodeJS.ProcessEnv = process.env): bigint { const n = Number(env.X402_RH_GAS_RESERVE_ETH || 0.0003); return BigInt(Math.floor((Number.isFinite(n) && n >= 0 ? n : 0.0003) * 1e18)); }
export function rhLedgerPath(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.X402_DATA_DIR || (fs.existsSync("/data") ? "/data" : path.join(process.cwd(), "data"));
  return path.join(dir, "rhbridge-owed.json");
}

export interface RhOwed { token: string; symbol: string; decimals: number; raw: string; usd: number; at: number; tx?: string }
export interface RhFlushed { at: number; dry: boolean; usd: number; tokenRaw: string; ethOutWei?: string; sellTx?: string; relaySteps?: string[]; usdcOut?: string; error?: string }
export interface RhLedger { owed: RhOwed[]; flushed: RhFlushed[] }

export function loadRhLedger(file = rhLedgerPath()): RhLedger {
  try { const j = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<RhLedger>; return { owed: Array.isArray(j.owed) ? j.owed : [], flushed: Array.isArray(j.flushed) ? j.flushed : [] }; }
  catch { return { owed: [], flushed: [] }; }
}
export function saveRhLedger(l: RhLedger, file = rhLedgerPath()): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(l));
  fs.renameSync(tmp, file);
}

/** The Robinhood twin of bridge.owedFor: a settled eip155:4663 payment in a known asset becomes a row. */
export function rhOwedFor(
  assets: Array<{ mint: string; symbol: string; decimals: number; network?: string }>,
  picked: { network?: string; asset?: string; amount?: string; maxAmountRequired?: string } | null | undefined,
  usd: number,
  tx?: string,
): RhOwed | null {
  if (!picked || String(picked.network || "") !== `eip155:${RH_CHAIN_ID}`) return null;
  const token = String(picked.asset || "").toLowerCase();
  const a = assets.find((x) => String(x.mint).toLowerCase() === token);
  const raw = String(picked.amount ?? picked.maxAmountRequired ?? "0");
  if (!a || !/^\d+$/.test(raw) || raw === "0") return null;
  // Only TOKEN2 has a pool we can sell into. USDG on Robinhood is a stable with no bridge we trust yet; note it
  // anyway so the ledger is honest, the flush skips what it cannot sell.
  return { token, symbol: a.symbol, decimals: a.decimals, raw, usd: Number.isFinite(usd) ? usd : 0, at: Date.now(), tx };
}
export function appendRhOwed(items: RhOwed[], file = rhLedgerPath()): number {
  const l = loadRhLedger(file); l.owed.push(...items); saveRhLedger(l, file); return l.owed.length;
}
export function rhOwedTotals(owed: RhOwed[]): { usd: number; token2Raw: bigint; other: Map<string, bigint> } {
  let usd = 0, token2Raw = 0n; const other = new Map<string, bigint>();
  for (const o of owed) { usd += o.usd; if (o.token === RH_TOKEN2.toLowerCase()) token2Raw += BigInt(o.raw); else other.set(o.token, (other.get(o.token) ?? 0n) + BigInt(o.raw)); }
  return { usd, token2Raw, other };
}
export function shouldRhFlush({ owedUsd, baseUsdc, minUsd, floorUsd }: { owedUsd: number; baseUsdc: number | null; minUsd: number; floorUsd: number }): boolean {
  if (owedUsd <= 0) return false;
  if (owedUsd >= minUsd) return true;
  return baseUsdc !== null && baseUsdc < floorUsd && owedUsd >= 0.5;
}

// ───────────── the sell: TOKEN2 -> WETH on v4 through the Universal Router, unwrapped to ETH ─────────────
// Universal Router commands / v4 actions, same constants neons.ts uses for the buy; the sell is the mirror.
// Encoded with viem: hand-rolled offsets around money are the wrong place to be clever.
const CMD_V4_SWAP = 0x10, CMD_UNWRAP_WETH = 0x0c, CMD_PERMIT2_TRANSFER_FROM = 0x02;
const ACT_SWAP_EXACT_IN_SINGLE = 0x06, ACT_SETTLE_ALL = 0x0c, ACT_TAKE = 0x0e;
const ADDRESS_THIS = "0x0000000000000000000000000000000000000002" as const;
const MSG_SENDER = "0x0000000000000000000000000000000000000001" as const;
const enc = (...words: (string | bigint | number)[]) => words.map(word).join("");
const ROUTER_ABI = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline)"]);

/** abi.encode((PoolKey,bool,uint128,uint128,uint160,bytes)) for ExactInputSingleParams: TOKEN2 -> WETH is currency1 -> currency0, so zeroForOne=false. */
export function exactInSingleParams(amountIn: bigint, minOut: bigint): string {
  return encodeAbiParameters([{ type: "tuple", components: [
    { type: "tuple", name: "poolKey", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] },
    { name: "zeroForOne", type: "bool" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" }, { name: "sqrtPriceLimitX96", type: "uint160" }, { name: "hookData", type: "bytes" }] }],
    [{ poolKey: { currency0: RH_POOL.currency0 as Hex, currency1: RH_POOL.currency1 as Hex, fee: RH_POOL.fee, tickSpacing: RH_POOL.tickSpacing, hooks: RH_POOL.hooks as Hex }, zeroForOne: false, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n, hookData: "0x" }]).slice(2);
}
/** Universal Router execute(): PERMIT2_TRANSFER_FROM(TOKEN2 -> router) · V4_SWAP(exact-in single, settle all, take WETH to router) · UNWRAP_WETH(to sender, >= minOut). */
export function sellCalldata(amountIn: bigint, minOutWei: bigint, deadline: bigint): string {
  const swap = ("0x" + exactInSingleParams(amountIn, minOutWei)) as Hex;
  const settleAll = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [RH_TOKEN2 as Hex, amountIn]);
  const take = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [RH_WETH as Hex, ADDRESS_THIS, 0n]);
  const plan = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [encodePacked(["uint8", "uint8", "uint8"], [ACT_SWAP_EXACT_IN_SINGLE, ACT_SETTLE_ALL, ACT_TAKE]), [swap, settleAll, take]]);
  const permit2 = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint160" }], [RH_TOKEN2 as Hex, ADDRESS_THIS, amountIn]);
  const unwrap = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [MSG_SENDER, minOutWei]);
  return encodeFunctionData({ abi: ROUTER_ABI, functionName: "execute", args: [encodePacked(["uint8", "uint8", "uint8"], [CMD_PERMIT2_TRANSFER_FROM, CMD_V4_SWAP, CMD_UNWRAP_WETH]), [permit2, plan, unwrap], deadline] });
}

async function erc20Balance(rpc: string, token: string, who: string): Promise<bigint> {
  const r = await rpcCall<string>(rpc, "eth_call", [{ to: token, data: selector("balanceOf(address)") + word(who) }, "latest"]);
  return BigInt(r || "0x0");
}
async function permit2Allowance(rpc: string, token: string, owner: string, spender: string): Promise<{ amount: bigint; expiration: bigint }> {
  const r = await rpcCall<string>(rpc, "eth_call", [{ to: PERMIT2, data: selector("allowance(address,address,address)") + word(owner) + word(token) + word(spender) }, "latest"]);
  const h = (r || "0x").slice(2).padStart(192, "0");
  return { amount: BigInt("0x" + h.slice(0, 64).slice(-40)) /* uint160 */, expiration: BigInt("0x" + h.slice(64, 128).slice(-12)) };
}
async function feeFields(rpc: string): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
  const gp = BigInt(await rpcCall<string>(rpc, "eth_gasPrice", []));
  const fee = gp * 12n / 10n + 1n;
  return { maxFeePerGas: fee, maxPriorityFeePerGas: fee > 1_000_000n ? 1_000_000n : fee };
}
async function txFor(rpc: string, from: string, to: string, data: string, value = 0n, gasLimit?: bigint): Promise<TxRequest> {
  const [nonceHex, fees] = await Promise.all([rpcCall<string>(rpc, "eth_getTransactionCount", [from, "pending"]), feeFields(rpc)]);
  const gas = gasLimit ?? (BigInt(await rpcCall<string>(rpc, "eth_estimateGas", [{ from, to, data, value: "0x" + value.toString(16) }])) * 13n / 10n);
  return { chainId: RH_CHAIN_ID, nonce: BigInt(nonceHex), ...fees, gasLimit: gas, to, value, data };
}

/** Quote the sell by simulation: eth_call the exact execute() and read the ETH delta is not possible in a call, so
 *  we ask the pool through a static router call with minOut=0 and read the router's returned WETH via a balance diff
 *  is also not possible. Instead: price from the pool's slot0 with a conservative haircut. Good enough for a min-out guard. */
export async function quoteSellWei(rpc: string, amountIn: bigint): Promise<bigint> {
  // slot0 via StateView-less path: call PoolManager.extsload(poolId slot). Pool id = keccak(abi.encode(poolKey)).
  const { keccak_256 } = await import("@noble/hashes/sha3.js");
  const keyEnc = Buffer.from(enc(RH_POOL.currency0, RH_POOL.currency1, RH_POOL.fee, RH_POOL.tickSpacing, RH_POOL.hooks), "hex");
  const poolId = Buffer.from(keccak_256(keyEnc)).toString("hex");
  // POOLS_SLOT = 6 in v4 PoolManager; slot0 lives at keccak256(abi.encode(poolId, 6))
  const slot = Buffer.from(keccak_256(Buffer.from(poolId + word(6), "hex"))).toString("hex");
  const raw = await rpcCall<string>(rpc, "eth_call", [{ to: RH_POOL_MANAGER, data: selector("extsload(bytes32)") + slot }, "latest"]);
  const sqrtPriceX96 = BigInt("0x" + (raw || "0x").slice(2).padStart(64, "0").slice(-40)); // low 160 bits
  if (sqrtPriceX96 === 0n) throw new Error("pool slot0 unreadable");
  // price of currency1 (TOKEN2) in currency0 (WETH) = 1 / (sqrtP^2 / 2^192)  => wethOut ≈ amountIn * 2^192 / sqrtP^2
  const out = (amountIn * (1n << 192n)) / (sqrtPriceX96 * sqrtPriceX96);
  return out * 97n / 100n; // 3% haircut for fee (fee is dynamic under the hook) + impact
}

export async function relayQuote(fromAddr: string, amountWei: bigint, fetchFn: typeof fetch = fetch): Promise<{ steps: Array<{ items: Array<{ data: { to: string; data: string; value?: string; chainId: number; gas?: string } } > }>; usdcOut: string; feeEth: string; seconds?: number }> {
  const r = await fetchFn("https://api.relay.link/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: fromAddr, recipient: bridgeRecipient(), originChainId: RH_CHAIN_ID, destinationChainId: 8453, originCurrency: ZERO, destinationCurrency: USDC_BASE, amount: amountWei.toString(), tradeType: "EXACT_INPUT" }) });
  const q = await r.json() as { steps?: unknown; details?: { currencyOut?: { amountFormatted?: string }; timeEstimate?: number }; fees?: { relayer?: { amountFormatted?: string } }; message?: string };
  if (!q?.steps) throw new Error(`relay: ${String(q?.message || JSON.stringify(q)).slice(0, 160)}`);
  return { steps: q.steps as never, usdcOut: String(q.details?.currencyOut?.amountFormatted ?? "?"), feeEth: String(q.fees?.relayer?.amountFormatted ?? "?"), seconds: q.details?.timeEstimate };
}

/** The TOKEN2/WETH pool is thin and hooked; a sell above what it will absorb reverts inside the router. Find the
 *  largest chunk (halving from `want`) that simulates clean with minOut = quote, so a flush never signs a revert. */
export async function sellableChunk(rpc: string, from: string, want: bigint, floor = 1_000n * 10n ** 18n): Promise<{ amount: bigint; minOut: bigint } | null> {
  let amt = want;
  for (let i = 0; i < 12 && amt >= floor; i++) {
    const minOut = await quoteSellWei(rpc, amt).catch(() => 0n);
    if (minOut > 0n) {
      const data = sellCalldata(amt, minOut, BigInt(Math.floor(Date.now() / 1000) + 600));
      try { await rpcCall<string>(rpc, "eth_call", [{ from, to: RH_UNIVERSAL_ROUTER, data }, "latest"]); return { amount: amt, minOut }; } catch { /* too big or not approved yet */ }
    }
    amt /= 2n;
  }
  return null;
}
export const RH_MAX_SELL_RAW = 400_000n * 10n ** 18n; // measured 2026-09-20: 500k clean, 1M rejected by the pool

let inflight = false;
type Log = (line: string) => void;
/** One tick: read the ledger, decide, sell TOKEN2 for ETH, relay ETH to Base USDC. Dry logs the plan and stops. */
export async function flushRhBridge(opts: { env?: NodeJS.ProcessEnv; fetchFn?: typeof fetch; log?: Log; file?: string; force?: boolean } = {}): Promise<{ acted: boolean; reason: string; plan?: Record<string, unknown> }> {
  const env = opts.env ?? process.env; const log = opts.log ?? ((l) => console.log(l)); const fetchFn = opts.fetchFn ?? fetch; const file = opts.file ?? rhLedgerPath(env);
  const mode = rhBridgeMode(env);
  if (mode === "off") return { acted: false, reason: "X402_RH_BRIDGE=off" };
  if (inflight) return { acted: false, reason: "flush in flight" };
  const ledger = loadRhLedger(file);
  if (!ledger.owed.length) return { acted: false, reason: "nothing owed" };
  const totals = rhOwedTotals(ledger.owed);
  if (totals.token2Raw === 0n) return { acted: false, reason: "owed, but nothing sellable (no TOKEN2)" };
  const rpc = rhRpc(env);
  const pk = env.X402_OPERATOR_PK; if (!pk) return { acted: false, reason: "X402_OPERATOR_PK unset" };
  const from = addressOf(pk);
  const recipient = bridgeRecipient(env);
  const [baseUsdc, have, ethWei] = await Promise.all([
    baseUsdcBalance(env.BASE_RPC ?? "https://mainnet.base.org", recipient, fetchFn),
    erc20Balance(rpc, RH_TOKEN2, from),
    rpcCall<string>(rpc, "eth_getBalance", [from, "latest"]).then(BigInt),
  ]);
  const sell0 = have < totals.token2Raw ? have : totals.token2Raw;
  const sell = sell0 > RH_MAX_SELL_RAW ? RH_MAX_SELL_RAW : sell0;
  const go = opts.force || shouldRhFlush({ owedUsd: totals.usd, baseUsdc, minUsd: rhMinUsd(env), floorUsd: baseFloorUsd(env) });
  let ethOut = 0n; let quoteErr = "";
  try { ethOut = await quoteSellWei(rpc, sell); } catch (e) { quoteErr = String((e as Error).message); }
  const plan = { event: mode === "on" ? "rhbridge_flush" : "rhbridge_plan", mode, owedUsd: Number(totals.usd.toFixed(4)), items: ledger.owed.length, token2Owed: totals.token2Raw.toString(), token2Have: have.toString(), sellRaw: sell.toString(), ethOutWei: ethOut.toString(), quoteErr, ethHave: ethWei.toString(), gasReserve: rhGasReserveWei(env).toString(), baseUsdc, recipient, go };
  if (!go) return { acted: false, reason: `owed $${totals.usd.toFixed(2)} below thresholds`, plan };
  log(`rhbridge ${JSON.stringify(plan)}`);
  if (sell === 0n) return { acted: false, reason: "payee holds no TOKEN2 to sell", plan };
  if (ethWei < rhGasReserveWei(env)) return { acted: false, reason: `operator ETH on Robinhood ${ethWei} below gas reserve ${rhGasReserveWei(env)}; top up gas first`, plan };
  if (quoteErr) return { acted: false, reason: `cannot price the sell: ${quoteErr}`, plan };
  if (mode === "dry") return { acted: false, reason: "dry", plan };

  inflight = true;
  const flushed: RhFlushed = { at: Date.now(), dry: false, usd: totals.usd, tokenRaw: sell.toString(), relaySteps: [] };
  try {
    // 1. Permit2 allowance for the router (one-time per operator): TOKEN2.approve(Permit2, max) then Permit2.approve(TOKEN2, router, max160, farFuture)
    const pa = await permit2Allowance(rpc, RH_TOKEN2, from, RH_UNIVERSAL_ROUTER);
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (pa.amount < sell || pa.expiration <= now) {
      const erc20Allow = BigInt(await rpcCall<string>(rpc, "eth_call", [{ to: RH_TOKEN2, data: selector("allowance(address,address)") + word(from) + word(PERMIT2) }, "latest"]) || "0x0");
      if (erc20Allow < sell) {
        const tx = await txFor(rpc, from, RH_TOKEN2, selector("approve(address,uint256)") + word(PERMIT2) + word((1n << 256n) - 1n));
        const r = await sendAndWait(rpc, tx, pk); if (r?.status !== "0x1") throw new Error("TOKEN2.approve(Permit2) failed");
        log(`rhbridge ${JSON.stringify({ event: "rhbridge_approve_erc20", tx: r.hash })}`);
      }
      const tx = await txFor(rpc, from, PERMIT2, selector("approve(address,address,uint160,uint48)") + word(RH_TOKEN2) + word(RH_UNIVERSAL_ROUTER) + word((1n << 160n) - 1n) + word((1n << 48n) - 1n));
      const r = await sendAndWait(rpc, tx, pk); if (r?.status !== "0x1") throw new Error("Permit2.approve(router) failed");
      log(`rhbridge ${JSON.stringify({ event: "rhbridge_approve_permit2", tx: r.hash })}`);
    }
    // 2. Sell TOKEN2 -> ETH, at the largest chunk the pool accepts right now (probed by simulation, never signed blind)
    const chunk = await sellableChunk(rpc, from, sell);
    if (!chunk) throw new Error("no sell size simulates clean; pool too thin or hook refusing");
    const sellNow = chunk.amount; const minOut = chunk.minOut;
    log(`rhbridge ${JSON.stringify({ event: "rhbridge_chunk", wanted: sell.toString(), selling: sellNow.toString(), minOutWei: minOut.toString() })}`);
    const deadline = now + 600n;
    const data = sellCalldata(sellNow, minOut, deadline);
    const before = ethWei;
    const tx = await txFor(rpc, from, RH_UNIVERSAL_ROUTER, data, 0n, 1_200_000n);
    const r = await sendAndWait(rpc, tx, pk); if (r?.status !== "0x1") throw new Error(`sell reverted (${r?.hash ?? "no receipt"})`);
    flushed.sellTx = r.hash; flushed.tokenRaw = sellNow.toString();
    const after = BigInt(await rpcCall<string>(rpc, "eth_getBalance", [from, "latest"]));
    const gained = after > before ? after - before : 0n; // net of gas
    flushed.ethOutWei = gained.toString();
    log(`rhbridge ${JSON.stringify({ event: "rhbridge_sold", tx: r.hash, sellRaw: sellNow.toString(), ethGainedWei: gained.toString() })}`);
    // 3. Relay ETH (all gained above the gas reserve) -> Base USDC
    const bridgeWei = after - rhGasReserveWei(env);
    if (bridgeWei <= 0n) throw new Error("sold, but nothing above the gas reserve to bridge");
    const q = await relayQuote(from, bridgeWei, fetchFn);
    log(`rhbridge ${JSON.stringify({ event: "rhbridge_relay_quote", bridgeWei: bridgeWei.toString(), usdcOut: q.usdcOut, feeEth: q.feeEth, seconds: q.seconds })}`);
    for (const step of q.steps) for (const item of step.items ?? []) {
      const d = item.data;
      if (Number(d.chainId) !== RH_CHAIN_ID) throw new Error("relay step on unexpected chain");
      const stx = await txFor(rpc, from, d.to, d.data, BigInt(d.value || 0), d.gas ? BigInt(d.gas) * 12n / 10n : undefined);
      const sr = await sendAndWait(rpc, stx, pk); if (sr?.status !== "0x1") throw new Error(`relay step reverted (${sr?.hash ?? "no receipt"})`);
      flushed.relaySteps!.push(sr.hash);
    }
    flushed.usdcOut = q.usdcOut;
    // 4. Settle the ledger: the sold TOKEN2 is no longer owed. Keep any non-TOKEN2 rows.
    const remaining: RhOwed[] = []; let left = sellNow;
    for (const o of ledger.owed) {
      if (o.token !== RH_TOKEN2.toLowerCase()) { remaining.push(o); continue; }
      const raw = BigInt(o.raw);
      if (left >= raw) { left -= raw; continue; }
      if (left > 0n) { remaining.push({ ...o, raw: (raw - left).toString() }); left = 0n; continue; }
      remaining.push(o);
    }
    saveRhLedger({ owed: remaining, flushed: [...ledger.flushed.slice(-49), flushed] }, file);
    log(`rhbridge ${JSON.stringify({ event: "rhbridge_done", usdcOut: q.usdcOut, sellTx: flushed.sellTx, relay: flushed.relaySteps, remainingRows: remaining.length })}`);
    return { acted: true, reason: `sold ${sellNow} TOKEN2, bridged ${bridgeWei} wei -> ~${q.usdcOut} USDC on Base${remaining.length ? `; ${remaining.length} rows still owed, next tick` : ""}`, plan };
  } catch (e) {
    flushed.error = String((e as Error).message).slice(0, 200);
    saveRhLedger({ owed: ledger.owed, flushed: [...ledger.flushed.slice(-49), flushed] }, file);
    log(`rhbridge ${JSON.stringify({ event: "rhbridge_failed", err: flushed.error, sellTx: flushed.sellTx })}`);
    return { acted: false, reason: flushed.error, plan };
  } finally { inflight = false; }
}

export function startRhBridgeLoop(log: Log = (l) => console.log(l), everyMs = 60_000): NodeJS.Timeout | null {
  if (rhBridgeMode() === "off") return null;
  const t = setInterval(() => { flushRhBridge({ log }).catch((e) => log(`rhbridge ${JSON.stringify({ event: "rhbridge_tick_failed", err: String((e as Error)?.message || e).slice(0, 200) })}`)); }, everyMs);
  t.unref?.();
  return t;
}
