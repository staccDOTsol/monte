import { Hono } from "hono";
import { z } from "zod";
import type { CovenantModule } from "../module.js";
import { codeHashOf } from "../codehash.js";

// Reference covenant: custody BTC and RGB assets, release only to destinations
// the ruleset allowlists. Proves the host plumbing end to end.
const params = z.object({ label: z.string().max(64).optional() }).strict();

export const vault: CovenantModule = {
  kind: "vault",
  codeHash: codeHashOf(import.meta.url),
  paramsSchema: params,

  async init(ctx) {
    ctx.commit({ type: "vault.init" });
  },

  routes(app: Hono, ctx) {
    app.get("/deposit", async (c) => {
      const { address } = await ctx.rln.read<{ address: string }>("address");
      return c.json({ btc_address: address });
    });

    app.post("/deposit/rgb", async (c) => {
      const body = await c.req.json<{ amount: string; proxy: string }>();
      const inv = await ctx.rln.read("rgbinvoice", {
        min_confirmations: 1,
        asset_id: null,
        assignment: { type: "Fungible", value: Number(body.amount) },
        expiration_timestamp: Math.floor(Date.now() / 1000) + 3600,
        witness: false,
        transport_endpoints: [body.proxy],
      });
      return c.json(inv);
    });

    app.get("/balance", async (c) => {
      const btc = await ctx.rln.read("btcbalance", { skip_sync: false });
      const assets = await ctx.rln.read("listassets", { filter_asset_schemas: [] });
      return c.json({ btc, assets });
    });

    app.post("/withdraw/btc", async (c) => {
      const { address, amount_sat } = await c.req.json<{ address: string; amount_sat: number }>();
      try {
        const res = await ctx.rln.act(
          "sendbtc",
          { amount: amount_sat, address, fee_rate: 1, skip_sync: false },
          [{ kind: "rln.sendbtc", asset: "btc", amount: BigInt(amount_sat), destination: address }],
        );
        ctx.commit({ type: "vault.withdraw.btc", address, amount_sat, txid: res.txid });
        return c.json(res);
      } catch (e) {
        return c.json({ error: (e as Error).message }, 403);
      }
    });
  },
};

