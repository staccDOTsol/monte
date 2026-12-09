// HTTP API (Hono). Mounted by the covenant host under /c/:covenantId, or
// standalone in tests. Amounts are decimal strings in and out.
import type { Context, Hono, MiddlewareHandler } from "hono";
import { MathError, parseAmount } from "../util/bigint.js";
import { jsonSafe } from "../util/canonical.js";
import { EngineError, validateAssetId } from "../pools/kinds.js";
import type { PoolEngine } from "../engine/engine.js";
import type { Reservation, TradeRequest } from "../pools/types.js";

/**
 * x402 payment hook. The bridge agent wires real x402 (@x402/hono); until a
 * gate is injected this stub lets requests through and marks the response so
 * nobody mistakes it for a paid route.
 */
export function x402Stub(route: string): MiddlewareHandler {
  return async (c, next) => {
    c.header("x-rgb402-x402", `stub; route=${route}; payment not enforced`);
    await next();
  };
}

export interface RouteOptions {
  /** returns the x402 middleware for a paid route; defaults to x402Stub */
  paymentGate?: (route: string) => MiddlewareHandler;
}

function send(c: Context, body: unknown, status = 200) {
  return c.json(jsonSafe(body) as Record<string, unknown>, status as 200);
}

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const b = await c.req.json();
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error();
    return b as Record<string, unknown>;
  } catch {
    throw new EngineError("BAD_REQUEST", "body must be a JSON object");
  }
}

function tradeRequest(b: Record<string, unknown>): TradeRequest {
  const poolId = String(b.poolId ?? "");
  const assetIn = validateAssetId(b.assetIn, "assetIn");
  const assetOut = validateAssetId(b.assetOut, "assetOut");
  if (b.amountIn !== undefined && b.amountOut !== undefined) throw new EngineError("BAD_REQUEST", "give amountIn or amountOut, not both");
  if (b.amountIn !== undefined) {
    if (b.minAmountOut === undefined) throw new EngineError("BAD_REQUEST", "minAmountOut is required with amountIn (slippage bound)");
    return { poolId, assetIn, assetOut, exactIn: true, amount: parseAmount(b.amountIn, "amountIn"), limit: parseAmount(b.minAmountOut, "minAmountOut") };
  }
  if (b.amountOut !== undefined) {
    if (b.maxAmountIn === undefined) throw new EngineError("BAD_REQUEST", "maxAmountIn is required with amountOut (slippage bound)");
    return { poolId, assetIn, assetOut, exactIn: false, amount: parseAmount(b.amountOut, "amountOut"), limit: parseAmount(b.maxAmountIn, "maxAmountIn") };
  }
  throw new EngineError("BAD_REQUEST", "amountIn or amountOut is required");
}

export function reservationView(r: Reservation): Record<string, unknown> {
  return {
    id: r.id,
    settlement: "lightning",
    poolId: r.poolId,
    status: r.status,
    reason: r.reason,
    quote: r.quote,
    expiresAt: r.expiresAt,
    rlnExpiresAt: r.rlnExpiresAt,
    paymentHash: r.paymentHash,
    swapstring: r.swapstring,
    takerPubkey: r.takerPubkey,
  };
}

/** Register the amm routes on `app`. `engine()` resolves the covenant's engine (it may still be initialising). */
export function ammRoutes(app: Hono, engine: () => Promise<PoolEngine>, opts: RouteOptions = {}): Hono {
  const pay = opts.paymentGate ?? x402Stub;

  app.onError((err, c) => {
    if (err instanceof EngineError) return c.json({ error: err.code, message: err.message }, err.status as 400);
    if (err instanceof MathError) return c.json({ error: err.code, message: err.message }, 422);
    console.error("[amm] unhandled", err);
    return c.json({ error: "INTERNAL", message: "internal error" }, 500);
  });

  app.get("/pools", async (c) => {
    const e = await engine();
    return send(c, { pools: e.listPools().map((p) => e.summary(p.id)) });
  });

  app.get("/pools/:id", async (c) => {
    const e = await engine();
    const id = c.req.param("id");
    return send(c, { ...e.summary(id), pendingQuotes: e.pendingFor(id).map(reservationView) });
  });

  // indicative: prices against the pool including every in-flight reservation, locks nothing
  app.post("/quote", pay("POST /quote"), async (c) => {
    const e = await engine();
    return send(c, { quote: e.quote(tradeRequest(await body(c))), binding: false });
  });

  // binding: lightning -> reservation + RLN swapstring; onchain -> deposit invoice
  app.post("/swap", pay("POST /swap"), async (c) => {
    const e = await engine();
    const b = await body(c);
    const req = tradeRequest(b);
    const settlement = b.settlement ?? "lightning";
    if (settlement === "lightning") {
      const r = await e.reserve(req);
      return send(
        c,
        {
          ...reservationView(r),
          next: [
            "your RGB Lightning node: POST /taker {swapstring}",
            `then: POST /swap/${r.id}/execute {takerPubkey} before expiresAt`,
          ],
        },
        201,
      );
    }
    if (settlement === "onchain") {
      if (!req.exactIn) throw new EngineError("UNSUPPORTED", "on-chain swaps are exact-in (you deposit amountIn)");
      const r = await e.openSwap({
        poolId: req.poolId,
        assetIn: req.assetIn,
        assetOut: req.assetOut,
        amountIn: req.amount,
        minAmountOut: req.limit,
        payoutInvoice: b.payoutInvoice,
        refundInvoice: b.refundInvoice,
      });
      return send(
        c,
        {
          id: r.op.id,
          settlement: "onchain",
          status: r.op.status,
          depositInvoice: r.op.legs[0]!.invoice,
          expiresAt: r.op.expiresAt,
          claimToken: r.claimToken,
          indicativeQuote: r.quote,
          note: "executes at the pool price when the deposit settles; refunded if below minAmountOut",
        },
        201,
      );
    }
    throw new EngineError("BAD_REQUEST", 'settlement must be "lightning" or "onchain"');
  });

  app.post("/swap/:id/execute", async (c) => {
    const e = await engine();
    const b = await body(c);
    const r = await e.execute(c.req.param("id"), String(b.takerPubkey ?? ""));
    return send(c, reservationView(r));
  });

  app.get("/swap/:id", async (c) => {
    const e = await engine();
    const id = c.req.param("id");
    if (id.startsWith("op_")) return send(c, { settlement: "onchain", ...e.opView(id) });
    return send(c, reservationView(e.getReservation(id)));
  });

  app.post("/liquidity/add", pay("POST /liquidity/add"), async (c) => {
    const e = await engine();
    const b = await body(c);
    if (e.getPool(String(b.poolId ?? "")).kind === "clmm") {
      const r = await e.openClmmPosition({
        poolId: String(b.poolId),
        tickLower: Number(b.tickLower),
        tickUpper: Number(b.tickUpper),
        amountA: parseAmount(b.amountA ?? "0", "amountA"),
        amountB: parseAmount(b.amountB ?? "0", "amountB"),
        minLiquidity: parseAmount(b.minLiquidity ?? "1", "minLiquidity"),
        udaInvoice: b.udaInvoice,
        refundInvoiceA: b.refundInvoiceA,
        refundInvoiceB: b.refundInvoiceB,
      });
      return send(
        c,
        {
          id: r.op.id,
          status: r.op.status,
          depositInvoices: r.op.legs.map((l) => ({ assetId: l.assetId, amount: l.expected, invoice: l.invoice })),
          note: "the position is delivered as a UDA to udaInvoice; return that UDA to close it",
          expiresAt: r.op.expiresAt,
          claimToken: r.claimToken,
        },
        201,
      );
    }
    const r = await e.openCpmmAdd({
      poolId: String(b.poolId ?? ""),
      amountA: parseAmount(b.amountA, "amountA"),
      amountB: parseAmount(b.amountB, "amountB"),
      minLp: parseAmount(b.minLp ?? "1", "minLp"),
      lpInvoice: b.lpInvoice,
      refundInvoiceA: b.refundInvoiceA,
      refundInvoiceB: b.refundInvoiceB,
    });
    return send(
      c,
      {
        id: r.op.id,
        status: r.op.status,
        depositInvoices: r.op.legs.map((l) => ({ assetId: l.assetId, amount: l.expected, invoice: l.invoice })),
        expiresAt: r.op.expiresAt,
        claimToken: r.claimToken,
      },
      201,
    );
  });

  app.post("/liquidity/remove", pay("POST /liquidity/remove"), async (c) => {
    const e = await engine();
    const b = await body(c);
    if (b.positionAssetId !== undefined) {
      const r = await e.closeClmmPosition({
        positionAssetId: String(b.positionAssetId),
        minA: parseAmount(b.minA ?? "0", "minA"),
        minB: parseAmount(b.minB ?? "0", "minB"),
        payoutInvoiceA: b.payoutInvoiceA,
        payoutInvoiceB: b.payoutInvoiceB,
        refundInvoice: b.refundInvoice,
      });
      return send(
        c,
        { id: r.op.id, status: r.op.status, positionId: r.position.id, returnUdaTo: r.op.legs[0]!.invoice, expiresAt: r.op.expiresAt, claimToken: r.claimToken },
        201,
      );
    }
    const r = await e.openCpmmRemove({
      poolId: String(b.poolId ?? ""),
      lpAmount: parseAmount(b.lpAmount, "lpAmount"),
      minA: parseAmount(b.minA ?? "0", "minA"),
      minB: parseAmount(b.minB ?? "0", "minB"),
      payoutInvoiceA: b.payoutInvoiceA,
      payoutInvoiceB: b.payoutInvoiceB,
      refundInvoice: b.refundInvoice,
    });
    return send(
      c,
      {
        id: r.op.id,
        status: r.op.status,
        returnSharesTo: r.op.legs[0]!.invoice,
        lpAssetId: r.op.legs[0]!.assetId,
        expiresAt: r.op.expiresAt,
        claimToken: r.claimToken,
      },
      201,
    );
  });

  app.get("/positions/:udaAssetId", async (c) => {
    const e = await engine();
    return send(c, e.positionByUda(c.req.param("udaAssetId")));
  });

  app.get("/liquidity/:id", async (c) => {
    const e = await engine();
    return send(c, e.opView(c.req.param("id")));
  });

  app.post("/ops/:opId/payouts/:payoutId/destination", async (c) => {
    const e = await engine();
    const b = await body(c);
    const p = await e.setPayoutDestination(c.req.param("opId"), c.req.param("payoutId"), b.claimToken, b.invoice);
    return send(c, { id: p.id, status: p.status });
  });

  app.get("/state-root", async (c) => {
    const e = await engine();
    return send(c, e.stateRoot());
  });

  app.get("/events", async (c) => {
    const e = await engine();
    const from = Math.max(1, Number(c.req.query("from") ?? 1) | 0);
    return send(c, { events: e.store.events(from, 500) });
  });

  return app;
}

