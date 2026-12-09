import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { getAddress, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { publicClientFor } from "./base.js";
import { Host, PolicyDenied } from "./host.js";
import { infraFromEnv } from "./infra.js";
import { hostKey, keyProviderFromEnv } from "./keys.js";
import { Store } from "./store.js";
import { loadModules } from "./modules/index.js";
import { devPaymentGate, type PaymentGate } from "./payments.js";
import { parseRuleset } from "./ruleset.js";
import { X402Rental } from "./x402.js";

const env = process.env;
const need = (k: string) => {
  const v = env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v;
};

const infra = infraFromEnv(env);
const cfg = {
  rlnBin: need("RLN_BIN"),
  dataDir: env.DATA_DIR ?? "./data",
  chain: infra.chain,
  apiPortBase: Number(env.COVENANT_API_PORT_BASE ?? 3201),
  peerPortBase: Number(env.COVENANT_PEER_PORT_BASE ?? 9801),
  pricePerHourUsd: Number(env.PRICE_PER_HOUR_USD ?? 0.1),
  codeVersion: infra.codeVersion,
  tickMs: Number(env.TICK_MS ?? 2000),
};

const modules = await loadModules();
const keys = keyProviderFromEnv();
const store = new Store(`${cfg.dataDir}/host.sqlite`);
const host = new Host(cfg, store, keys, modules, infra);

// x402 rental (spec lines 1 and 4). Without X402_PAY_TO the host runs the dev gate.
let rental: X402Rental | undefined;
if (env.X402_PAY_TO) {
  if (!isAddress(env.X402_PAY_TO, { strict: false })) throw new Error("X402_PAY_TO must be an EVM address");
  const network = infra.x402.network ?? "eip155:84532";
  const publicClient = infra.evm ? publicClientFor(infra.evm) : undefined;
  const facilitatorAccount = publicClient ? privateKeyToAccount(await hostKey(keys, "facilitator")) : undefined;
  rental = new X402Rental({
    network,
    payTo: getAddress(env.X402_PAY_TO),
    facilitatorUrl: infra.x402.facilitatorUrl,
    pricePerLeaseUsd: Number(env.PRICE_PER_LEASE_USD ?? 0.1),
    leaseHours: Number(env.LEASE_HOURS ?? 24),
    usdc: infra.evm?.usdc,
    factory: infra.evm?.factory,
    tokenPrices: JSON.parse(env.X402_TOKEN_PRICES_JSON ?? "{}") as Record<string, string>,
    publicClient,
    facilitatorAccount,
    log: (m) => console.log(`[x402] ${m}`),
  });
  await rental.init();
  host.attestedExtras = {
    x402: { network, pay_to: getAddress(env.X402_PAY_TO), self_facilitator: facilitatorAccount?.address ?? null, token_prices: rental.cfg.tokenPrices, price_per_lease_usd: rental.cfg.pricePerLeaseUsd, lease_hours: rental.cfg.leaseHours },
  };
}
const pay: PaymentGate = rental ? rental.gate() : devPaymentGate(store);
const leaseHours = rental ? rental.cfg.leaseHours : undefined;

const app = new Hono();

// Validate a create request before any payment is asked for, so an invalid
// ruleset is never charged (leases settle up front).
app.use("/covenants", async (c, next) => {
  if (c.req.method !== "POST") return next();
  try {
    const body = await c.req.json<{ ruleset: unknown }>();
    host.hashOf(parseRuleset(body.ruleset));
  } catch (e) {
    return c.json({ error: `invalid ruleset: ${(e as Error).message}` }, 400);
  }
  return next();
});
app.use("/covenants/:id/extend", async (c, next) => {
  if (!store.getCovenant(c.req.param("id"))) return c.json({ error: "not found" }, 404);
  return next();
});
if (rental) app.use(rental.middleware());

app.get("/", (c) =>
  c.json({
    service: "rgb402 covenant host",
    spec: "x402 on Base rents TEE compute; covenants custody RGB under hashed rulesets",
    kinds: [...modules.values()].map((m) => ({ kind: m.kind, code_hash: m.codeHash })),
    price_per_hour_usd: cfg.pricePerHourUsd,
    x402: rental ? rental.describe() : "dev",
    key_mode: keys.mode,
    network: cfg.chain.network,
  }),
);
app.get("/health", (c) => c.json({ ok: true, state: store.head() }));
app.get("/attestation", async (c) => c.json(await host.attestation()));
app.get("/covenants", (c) => c.json(store.listCovenants().map((r) => host.describe(r.id))));
app.get("/covenants/:id", (c) => {
  const d = host.describe(c.req.param("id"));
  return d ? c.json(d) : c.json({ error: "not found" }, 404);
});
// Operating funds: BTC for UTXOs and on-chain fees, ETH for gas on Base.
app.get("/covenants/:id/funding", async (c) => {
  const f = await host.funding(c.req.param("id"));
  return f ? c.json(f) : c.json({ error: "not found" }, 404);
});
app.get("/covenants/:id/log", (c) => {
  const id = c.req.param("id");
  if (!store.getCovenant(id)) return c.json({ error: "not found" }, 404);
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 200) || 200, 1), 5000);
  const rows = store.db.prepare("SELECT seq, at, event, root FROM log WHERE covenant_id = ? ORDER BY seq DESC LIMIT ?").all(id, limit) as Array<{ seq: number; at: number; event: string; root: string }>;
  return c.json(rows.map((r) => ({ seq: r.seq, at: r.at, root: r.root, event: JSON.parse(r.event).event })));
});

// Spec line 1: x402 rents TEE compute. Body: { ruleset, hours }.
app.post("/covenants", async (c) => {
  const body = await c.req.json<{ ruleset: unknown; hours: number }>();
  const hours = leaseHours ?? Math.max(1, Math.floor(body.hours ?? 1));
  const paid = await pay(c, hours * cfg.pricePerHourUsd, "covenant.create");
  if (paid instanceof Response) return paid;
  try {
    const existed = !!store.getCovenant(host.hashOf(parseRuleset(body.ruleset)).hash);
    const id = await host.create(body.ruleset, hours * 3600);
    // Paying to "create" a covenant that already exists buys the same lease block.
    if (existed) host.extend(id, hours * 3600);
    store.recordPayment(paid.receiptId, id, "covenant.create", { asset: paid.asset, amount: paid.amount, tx: paid.tx });
    store.append(id, { type: "payment", purpose: "covenant.create", receipt: paid.receiptId, usd: paid.usd, asset: paid.asset, amount: paid.amount ?? null, payer: paid.payer ?? null, tx: paid.tx ?? null });
    return c.json({ ...host.describe(id), payment: paid }, 201);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
});

// Spec line 4: any accepted asset (USDC or an rgb402 wrapped token) extends the lease.
app.post("/covenants/:id/extend", async (c) => {
  const id = c.req.param("id");
  if (!store.getCovenant(id)) return c.json({ error: "not found" }, 404);
  const { hours } = await c.req.json<{ hours?: number }>().catch(() => ({ hours: 1 }));
  const h = leaseHours ?? Math.max(1, Math.floor(hours ?? 1));
  const paid = await pay(c, h * cfg.pricePerHourUsd, "covenant.extend");
  if (paid instanceof Response) return paid;
  if (!store.recordPayment(paid.receiptId, id, "covenant.extend", { asset: paid.asset, amount: paid.amount, tx: paid.tx })) return c.json({ error: "payment replayed" }, 409);
  const until = host.extend(id, h * 3600);
  store.append(id, { type: "payment", purpose: "covenant.extend", receipt: paid.receiptId, usd: paid.usd, asset: paid.asset, amount: paid.amount ?? null, payer: paid.payer ?? null, tx: paid.tx ?? null, rgbAssetId: paid.rgbAssetId ?? null });
  return c.json({ lease_until: until, payment: paid });
});

app.all("/c/:id/*", (c) => host.dispatch(c.req.param("id"), c.req.raw));
app.all("/c/:id", (c) => host.dispatch(c.req.param("id"), c.req.raw));

app.onError((e, c) => c.json({ error: e.message }, e instanceof PolicyDenied ? 403 : 500));

const port = Number(env.PORT ?? 4020);
await host.bootAll();
host.startTicker();
const server = serve({ fetch: app.fetch, port, hostname: env.HOST ?? "127.0.0.1" });
console.log(`rgb402 host on :${port} (${cfg.chain.network}, keys: ${keys.mode}, modules: ${[...modules.keys()].join(",")})`);

let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`[host] ${signal}: stopping covenants`);
  server.close();
  await host.stopAll().catch((e) => console.error(`[host] stop failed: ${(e as Error).message}`));
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

