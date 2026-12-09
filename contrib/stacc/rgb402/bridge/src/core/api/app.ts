import { Hono, type Context, type MiddlewareHandler } from "hono";
import { getAddress, isAddress, type Address } from "viem";
import { AmountError, big, formatUnits, parseBaseUnits } from "../amount.js";
import type { Bridge } from "../bridge.js";
import type { DepositRow, Rail, WithdrawalRow } from "../db/store.js";
import { BTC_ASSET_ID, tokenAbi } from "../evm/abi.js";
import { AssetError } from "../flows/assets.js";
import { createInDeposit, createRgbToUsdcDeposit, precheckIn, precheckRgbToUsdc } from "../flows/deposits.js";
import { FlowError } from "../flows/deps.js";
import { mirrorReserves } from "../flows/mirror.js";
import { createOutOrder, createUsdcToRgbOrder, quoteOut, quoteUsdcToRgb } from "../flows/withdrawals.js";
import { toApiJson } from "../json.js";
import { describeChannels } from "../lightning/policy.js";
import { errMsg } from "../log.js";
import { RlnError, RlnTransportError } from "../rln/client.js";
import { paymentRefFromHeader } from "../x402/gateway.js";
import { feeAccepts, outFee } from "../x402/pricing.js";

type Env = { Variables: { parsed: unknown } };

function json(c: Context, body: unknown, status: 200 | 201 | 400 | 402 | 404 | 409 | 500 | 502 | 503 = 200) {
  return c.json(toApiJson(body) as Record<string, unknown>, status);
}

function errorResponse(c: Context, e: unknown) {
  if (e instanceof FlowError || e instanceof AssetError) return json(c, { error: e.message }, e.status as 400);
  if (e instanceof AmountError) return json(c, { error: e.message }, 400);
  if (e instanceof RlnTransportError) return json(c, { error: "Bitcoin node unavailable" }, 503);
  if (e instanceof RlnError) return json(c, { error: `Bitcoin node rejected the request: ${e.rlnName}` }, e.status >= 500 ? 502 : 409);
  if (e instanceof Error && /UNIQUE constraint failed: (deposits|withdrawals)\.(fee_|x402_|token|from_address)/.test(e.message))
    return json(c, { error: "this payment authorization was already used for another order" }, 409);
  return json(c, { error: "internal error" }, 500);
}

async function readBody(c: Context): Promise<Record<string, unknown>> {
  let b: unknown;
  try {
    b = await c.req.json();
  } catch {
    throw new FlowError("request body must be JSON");
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new FlowError("request body must be a JSON object");
  return b as Record<string, unknown>;
}

function onlyKeys(b: Record<string, unknown>, keys: string[]): void {
  const extra = Object.keys(b).filter((k) => !keys.includes(k));
  if (extra.length > 0) throw new FlowError(`unknown field(s): ${extra.join(", ")}`);
}

function str(b: Record<string, unknown>, k: string): string {
  const v = b[k];
  if (typeof v !== "string" || v.trim() === "") throw new FlowError(`${k} is required`);
  return v.trim();
}

function addr(b: Record<string, unknown>, k: string): Address {
  const v = str(b, k);
  if (!isAddress(v, { strict: false })) throw new FlowError(`${k} must be an EVM address`);
  return getAddress(v);
}

export function presentDeposit(r: DepositRow) {
  return {
    deposit_id: r.id,
    flow: r.flow === "in" ? "rgb_btc_to_base" : "rgb_to_usdc",
    state: r.state,
    asset: r.asset,
    rail: r.rail,
    amount: r.amount,
    recipient: r.recipient,
    invoice: r.invoice,
    expires_at: r.expires_at,
    fee: { status: r.fee_status, asset: r.fee_asset, amount: r.fee_amount, tx: r.fee_tx },
    received: r.received_amount ? { amount: r.received_amount, btc_txid: r.btc_txid, rgb_txid: r.rgb_txid, confirmations: r.confirmations } : null,
    base: { token: r.token, tx: r.mint_tx, kind: r.flow === "in" ? "mint" : "usdc_transfer" },
    late: r.late_of || r.late_redeposit ? { late_of: r.late_of ?? null, redeposit: r.late_redeposit ?? null } : null,
    error: r.error,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export function presentWithdrawal(w: WithdrawalRow) {
  return {
    withdrawal_id: w.id,
    out_id: w.source === "usdc" ? null : w.id,
    source: w.source === "event" ? "burnToBitcoin" : w.source === "x402" ? "x402_out" : "usdc_to_rgb",
    state: w.state,
    asset: w.asset,
    token: w.token,
    amount: w.amount,
    fee: w.fee,
    destination: w.destination,
    route: w.route,
    from: w.from_address,
    funding: { status: w.funding_status, tx: w.funding_tx },
    burn_tx: w.burn_tx,
    payout: {
      attempts: w.pay_attempts,
      rgb_txid: w.rgb_txid,
      btc_txid: w.btc_txid,
      payment_hash: w.payment_hash,
      preimage: w.payment_preimage,
    },
    refund: w.refund_status
      ? { status: w.refund_status, kind: w.refund_kind ?? null, amount: w.refund_amount ?? null, deposit_id: w.refund_deposit_id ?? null, tx: w.refund_tx ?? null }
      : null,
    error: w.error,
    created_at: w.created_at,
    updated_at: w.updated_at,
  };
}

/** Build the HTTP API. Free endpoints and the four x402-paid endpoints. No admin or passthrough routes. */
export function createApp(bridge: Bridge): Hono<Env> {
  const app = new Hono<Env>();
  const pay = bridge.gateway.middleware();
  const flows = bridge.flows;
  const rules = bridge.ctx.rules;

  const requireReady: MiddlewareHandler<Env> = async (c, next) => {
    if (!bridge.isReady()) {
      const h = bridge.health();
      return json(c, { error: "bridge not ready", refused: h.refused, lease: h.lease.status, rln: h.rln.status }, 503);
    }
    await next();
  };

  const validate =
    (fn: (b: Record<string, unknown>) => Promise<unknown>): MiddlewareHandler<Env> =>
    async (c, next) => {
      try {
        c.set("parsed", await fn(await readBody(c)));
      } catch (e) {
        return errorResponse(c, e);
      }
      await next();
    };

  // ------------------------------------------------------------ free endpoints

  app.get("/", (c) => {
    const usdc = bridge.registry.usdc;
    const tokens = bridge.registry.payAssets();
    const h = bridge.health();
    return json(c, {
      service: "rgb402 bridge",
      description: "TEE-operated two-way bridge between RGB assets / BTC (on-chain and Lightning) and Base; every operation is an x402-paid HTTP endpoint.",
      code_version: bridge.ctx.infra.codeVersion,
      ready: h.ready,
      tee_mode: h.tee_mode,
      bridge_address: bridge.bridgeAddress,
      chain_id: bridge.ctx.evm.chainId,
      factory: rules.chain.factory,
      usdc: rules.chain.usdc,
      bitcoin_network: bridge.bitcoinNetwork ?? null,
      rln_node_pubkey: h.rln.pubkey,
      endpoints: {
        "POST /v1/in": "x402 fee; {asset, amount, recipient, rail} -> invoice; wrapped token minted on Base after settlement",
        "POST /v1/out": "x402 paid in the wrapped token (amount + fee); {asset, amount, destination}",
        "POST /v1/usdc-to-rgb": "x402 paid in USDC (amount + fee); {amount, destination}",
        "POST /v1/rgb-to-usdc": "x402 fee; {amount, recipient} -> RGB invoice for USDC.rgb402; USDC paid on Base",
        "GET /v1/assets": "bridged assets",
        "GET /v1/reserves": "proof of reserves",
        "GET /v1/deposits/:id": "deposit status",
        "GET /v1/withdrawals/:id": "withdrawal status (id = outId for BridgeOut burns)",
        "GET /attestation": "TDX quote binding the bridge key, RLN node, factory, chain and code version",
        "GET /health": "liveness, freshness anchor, lease",
      },
      pricing: {
        in: usdc ? feeAccepts("in", usdc, tokens, rules).map((l) => ({ asset: l.asset.address, symbol: l.asset.symbol, rgb_asset_id: l.asset.rgbAssetId ?? null, amount: l.amount })) : [],
        rgb_to_usdc: usdc ? feeAccepts("rgb_to_usdc", usdc, tokens, rules).map((l) => ({ asset: l.asset.address, symbol: l.asset.symbol, rgb_asset_id: l.asset.rgbAssetId ?? null, amount: l.amount })) : [],
        out: { in_token: true, bps: rules.pricing.outFeeBps, min: rules.pricing.outFeeMin, example_fee_for_1000000: outFee(1_000_000n, rules) },
        usdc_to_rgb: { asset: rules.chain.usdc, fixed: rules.pricing.usdcToRgbFeeUsdc, bps: rules.pricing.usdcToRgbFeeBps },
      },
      lightning: {
        htlc_min_msat: rules.lightning.htlcMinMsat,
        max_rgb_payout_msat: rules.lightning.maxRgbPayoutMsat,
        note: "Every RGB Lightning payment carries at least HTLC_MIN_MSAT of bitcoin. Bridge-issued RGB Lightning invoices request exactly that; RGB Lightning payouts attach at most max_rgb_payout_msat. Channels need at least HTLC_MIN_MSAT on the sending side in each direction.",
      },
      confirmations: { bitcoin: rules.bitcoin.minConfirmations, base: rules.chain.confirmations },
      x402: { scheme: "exact", network: `eip155:${bridge.ctx.evm.chainId}`, wrapped_tokens_self_facilitated: true, lightning_scheme: "planned (stub)" },
    });
  });

  app.get("/health", (c) => {
    const h = bridge.health();
    return json(c, h, h.ok ? 200 : 503);
  });

  app.get("/attestation", async (c) => {
    try {
      return json(c, await bridge.attestation());
    } catch (e) {
      return json(c, { error: `attestation unavailable: ${errMsg(e)}` }, 503);
    }
  });

  app.get("/v1/assets", async (c) => {
    const assets = bridge.registry.deployedTokens().map((a) => ({
      rgb_asset_id: a.rgb_asset_id,
      token: a.token,
      name: a.name,
      symbol: a.symbol,
      decimals: a.decimals,
      schema: a.schema,
      eip712: { name: a.name, version: "1" },
    }));
    let channels: unknown = null;
    if (bridge.isReady()) {
      try {
        channels = describeChannels((await bridge.rln.listchannels()).channels, rules.lightning.htlcMinMsat);
      } catch {
        channels = null;
      }
    }
    return json(c, {
      assets,
      btc: { rgb_asset_id: BTC_ASSET_ID, decimals: 8, token: assets.find((a) => a.rgb_asset_id === BTC_ASSET_ID)?.token ?? null },
      usdc_mirror: { rgb_asset_id: bridge.registry.mirrorAssetId() ?? null, name: rules.mirror.name, ticker: rules.mirror.ticker },
      lightning_channels: channels,
    });
  });

  app.get("/v1/reserves", async (c) => {
    if (!bridge.isReady()) return json(c, { error: "bridge not ready" }, 503);
    try {
      const pc = bridge.ctx.evm.publicClient;
      const out = [];
      for (const a of bridge.registry.deployedTokens()) {
        const supply = await pc.readContract({ address: getAddress(a.token), abi: tokenAbi, functionName: "totalSupply" });
        let held: bigint;
        let detail: Record<string, unknown>;
        if (a.rgb_asset_id === BTC_ASSET_ID) {
          const [bal, node] = await Promise.all([bridge.rln.btcbalance({ skip_sync: false }), bridge.rln.nodeinfo()]);
          const lnSat = big(node.local_balance_sat);
          held = big(bal.vanilla.settled) + big(bal.colored.settled) + lnSat;
          detail = { onchain_vanilla: big(bal.vanilla.settled), onchain_colored: big(bal.colored.settled), lightning_local: lnSat };
        } else {
          const bal = await bridge.rln.assetbalance({ asset_id: a.rgb_asset_id });
          held = big(bal.settled) + big(bal.offchain_outbound);
          detail = { settled: big(bal.settled), spendable: big(bal.spendable), lightning_local: big(bal.offchain_outbound) };
        }
        out.push({
          rgb_asset_id: a.rgb_asset_id,
          token: a.token,
          decimals: a.decimals,
          held_on_bitcoin: held,
          wrapped_total_supply: supply,
          covered: held >= supply,
          held_display: formatUnits(held, a.decimals),
          supply_display: formatUnits(supply, a.decimals),
          detail,
        });
      }
      const mirror = await mirrorReserves(flows).catch(() => null);
      return json(c, { as_of: new Date().toISOString(), assets: out, usdc_mirror: mirror, note: "Wrapped tokens held by the bridge itself (collected x402 fees) are included in totalSupply." });
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  app.get("/v1/deposits/:id", (c) => {
    const r = bridge.ctx.store.getDeposit(c.req.param("id").toLowerCase());
    return r ? json(c, presentDeposit(r)) : json(c, { error: "not found" }, 404);
  });

  app.get("/v1/withdrawals/:id", (c) => {
    const w = bridge.ctx.store.getWithdrawal(c.req.param("id").toLowerCase());
    return w ? json(c, presentWithdrawal(w)) : json(c, { error: "not found" }, 404);
  });

  // ------------------------------------------------------------ x402-paid endpoints

  const needPayment = (c: Context) => {
    const ref = paymentRefFromHeader(c.req.header("payment-signature") ?? c.req.header("x-payment"));
    if (!ref) throw new FlowError("missing or unsupported payment payload", 402);
    return ref;
  };

  app.post(
    "/v1/in",
    requireReady,
    validate(async (b) => {
      onlyKeys(b, ["asset", "amount", "recipient", "rail"]);
      const req = { asset: str(b, "asset"), amount: parseBaseUnits(b.amount), recipient: addr(b, "recipient"), rail: str(b, "rail") as Rail };
      await precheckIn(flows, req);
      return req;
    }),
    pay,
    async (c) => {
      try {
        const row = await createInDeposit(flows, c.get("parsed") as Parameters<typeof createInDeposit>[1], needPayment(c));
        return json(c, presentDeposit(row), 201);
      } catch (e) {
        return errorResponse(c, e);
      }
    },
  );

  app.post(
    "/v1/out",
    requireReady,
    validate(async (b) => {
      onlyKeys(b, ["asset", "amount", "destination"]);
      const req = { asset: str(b, "asset"), amount: parseBaseUnits(b.amount), destination: str(b, "destination") };
      await quoteOut(flows, req);
      return req;
    }),
    pay,
    async (c) => {
      try {
        const row = await createOutOrder(flows, c.get("parsed") as Parameters<typeof createOutOrder>[1], needPayment(c));
        return json(c, presentWithdrawal(row), 201);
      } catch (e) {
        return errorResponse(c, e);
      }
    },
  );

  app.post(
    "/v1/usdc-to-rgb",
    requireReady,
    validate(async (b) => {
      onlyKeys(b, ["amount", "destination"]);
      const req = { amount: parseBaseUnits(b.amount), destination: str(b, "destination") };
      await quoteUsdcToRgb(flows, req);
      return req;
    }),
    pay,
    async (c) => {
      try {
        const row = await createUsdcToRgbOrder(flows, c.get("parsed") as Parameters<typeof createUsdcToRgbOrder>[1], needPayment(c));
        return json(c, presentWithdrawal(row), 201);
      } catch (e) {
        return errorResponse(c, e);
      }
    },
  );

  app.post(
    "/v1/rgb-to-usdc",
    requireReady,
    validate(async (b) => {
      onlyKeys(b, ["amount", "recipient"]);
      const req = { amount: parseBaseUnits(b.amount), recipient: addr(b, "recipient") };
      await precheckRgbToUsdc(flows, req);
      return req;
    }),
    pay,
    async (c) => {
      try {
        const row = await createRgbToUsdcDeposit(flows, c.get("parsed") as Parameters<typeof createRgbToUsdcDeposit>[1], needPayment(c));
        return json(c, presentDeposit(row), 201);
      } catch (e) {
        return errorResponse(c, e);
      }
    },
  );

  app.notFound((c) => json(c, { error: "not found" }, 404));
  app.onError((e, c) => {
    bridge.ctx.log.error("unhandled API error", { err: errMsg(e) });
    return json(c, { error: "internal error" }, 500);
  });
  return app;
}

