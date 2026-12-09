// DEV HARNESS ONLY. Runs one amm pool against an already unlocked RGB
// Lightning Node over plain HTTP, without the covenant host: no TEE, no
// policy gate, no lease, no attestation. In production the host mounts
// src/covenant/module.ts instead and supplies the gated RLN client and keys.
//
//   RLN_URL=http://127.0.0.1:3101 POOL='{"kind":"cpmm","assetA":"rgb:...","assetB":"rgb:...","params":{}}' \
//   DATA_DIR=./data PORT=3301 npx tsx src/main.ts
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { PoolEngine } from "./engine/engine.js";
import { ammRoutes } from "./http/app.js";
import { httpRln } from "./settlement/rln/client.js";
import { Store } from "./store/db.js";
import { sha256Hex } from "./util/canonical.js";
import { systemClock } from "./util/lane.js";

const env = process.env;
const rlnUrl = env.RLN_URL ?? "http://127.0.0.1:3101";
const poolJson = env.POOL;
if (!poolJson) throw new Error("set POOL to a pool definition JSON");
const pool = JSON.parse(poolJson) as Record<string, unknown>;
const dataDir = env.DATA_DIR ?? "./data";
mkdirSync(dataDir, { recursive: true });
const scope = sha256Hex(`dev:${poolJson}`);

console.warn("[amm] DEV HARNESS: no TEE, no covenant policy gate, no attestation. Regtest/testnet only.");
const store = new Store(join(dataDir, `amm-dev-${scope.slice(0, 12)}.sqlite`), scope);
const engine = new PoolEngine({
  scope,
  store,
  rln: httpRln(rlnUrl, { token: env.RLN_TOKEN }),
  clock: systemClock,
  log: (m, meta) => console.log(`[amm] ${m}`, meta ?? ""),
  config: {
    onchain: {
      minConfirmations: Number(env.MIN_CONF ?? 1),
      feeRate: Number(env.FEE_RATE ?? 5),
      transportEndpoints: [env.PROXY_ENDPOINT ?? "rpc://127.0.0.1:3000/json-rpc"],
      minDestinationValiditySec: 4 * 3600,
    },
  },
});
await engine.createPool(pool);
setInterval(() => void engine.tick().catch((e) => console.error("[amm] tick", e)), Number(env.TICK_MS ?? 2000)).unref();
const app = ammRoutes(new Hono(), async () => engine);
const port = Number(env.PORT ?? 3301);
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
console.log(`[amm] dev pool(s) ${engine.listPools().map((p) => p.id).join(",")} on http://127.0.0.1:${port}`);

