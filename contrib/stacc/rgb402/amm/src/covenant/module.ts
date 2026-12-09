// The amm as covenant kinds for the rgb402 host (host/src/module.ts). One
// covenant = one pool: the ruleset's params define the pool, the covenant hash
// (ruleset + this package's code hash) is the pool's identity and key root,
// and every RLN side effect goes through the host's policy-gated client.
//
// Kinds: "cpmm" (Raydium cp-swap math, IFA LP shares from a treasury float),
// "launch" (virtual-reserve curve graduating into a locked CPMM, NIA token),
// "nav" (fly.eat.ag reserve-backed coin, IFA float). "clmm" is not offered
// until the user picks a license-clean CLMM base.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Hono } from "hono";
import { createHash } from "node:crypto";
import { PoolEngine, type EngineConfig, type LeasePhase } from "../engine/engine.js";
import { ammRoutes, type RouteOptions } from "../http/app.js";
import { CurveRegistry } from "../math/curve/types.js";
import { normalizeDefinition } from "../pools/kinds.js";
import { Store } from "../store/db.js";
import { systemClock, type Clock } from "../util/lane.js";
import { rlnFromGated, type GatedRlnLike } from "./gated-rln.js";

// ---- host interface, structurally identical to host/src/module.ts -----------

export interface CovenantContextLike {
  id: string;
  ruleset: { kind: string; params: Record<string, unknown> } & Record<string, unknown>;
  params: unknown;
  rln: GatedRlnLike;
  kv: { get<T>(k: string): T | undefined; set(k: string, v: unknown): void };
  commit(event: Record<string, unknown>): { seq: number; root: string };
  phase(): LeasePhase;
  log(msg: string): void;
  /** Per-covenant private directory (host: DATA_DIR/covenants/<id>/module) for the amm's SQLite file. */
  dataDir?: string;
}

export interface CovenantModuleLike {
  kind: string;
  codeHash: string;
  paramsSchema: z.ZodTypeAny;
  init(ctx: CovenantContextLike): Promise<void>;
  routes(app: Hono, ctx: CovenantContextLike): void;
  onTick?(ctx: CovenantContextLike): Promise<void>;
}

// ---- code hash: every source file of the amm, so any engine change changes identity

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else if (/\.(ts|js)$/.test(name)) out.push(p);
  }
  return out;
}

export function ammCodeHash(srcDir = SRC_DIR): string {
  const h = createHash("sha256");
  for (const f of listFiles(srcDir).sort()) {
    h.update(relative(srcDir, f).replaceAll("\\", "/"));
    h.update("\0");
    h.update(readFileSync(f));
    h.update("\0");
  }
  return h.digest("hex");
}

export const AMM_CODE_HASH = ammCodeHash();

// ---- params ------------------------------------------------------------------

const engineOverrides = z
  .object({
    reservationTtlMs: z.number().int().min(5_000).max(600_000).optional(),
    rlnSwapTimeoutSec: z.number().int().min(30).max(86_400).optional(),
    maxPendingPerPool: z.number().int().min(1).max(64).optional(),
    depositTtlMs: z.number().int().min(60_000).optional(),
    floatBatch: z.string().regex(/^\d+$/).optional(),
    checkChannels: z.boolean().optional(),
    tickMs: z.number().int().min(250).max(60_000).optional(),
    onchain: z
      .object({
        minConfirmations: z.number().int().min(0).max(100),
        feeRate: z.number().int().min(1).max(10_000),
        transportEndpoints: z.array(z.string().min(1)).min(1),
        minDestinationValiditySec: z.number().int().min(0),
      })
      .strict()
      .optional(),
  })
  .strict();

export function ammParamsSchema(kind: "cpmm" | "launch" | "nav"): z.ZodTypeAny {
  return z
    .object({
      assetA: z.string().min(1),
      assetB: z.string().min(1).optional(),
      params: z.record(z.string(), z.unknown()),
      engine: engineOverrides.optional(),
    })
    .strict()
    .superRefine((v, zctx) => {
      try {
        normalizeDefinition({ kind, ...v }, { curves: new CurveRegistry(), clmm: new Map() });
      } catch (e) {
        zctx.addIssue({ code: z.ZodIssueCode.custom, message: (e as Error).message });
      }
    });
}

export type AmmParams = {
  assetA: string;
  assetB?: string;
  params: Record<string, unknown>;
  engine?: z.infer<typeof engineOverrides>;
};

function engineConfig(p: AmmParams): Partial<EngineConfig> {
  const e = p.engine ?? {};
  const out: Partial<EngineConfig> = {};
  if (e.reservationTtlMs !== undefined) out.reservationTtlMs = e.reservationTtlMs;
  if (e.rlnSwapTimeoutSec !== undefined) out.rlnSwapTimeoutSec = e.rlnSwapTimeoutSec;
  if (e.maxPendingPerPool !== undefined) out.maxPendingPerPool = e.maxPendingPerPool;
  if (e.depositTtlMs !== undefined) out.depositTtlMs = e.depositTtlMs;
  if (e.floatBatch !== undefined) out.floatBatch = BigInt(e.floatBatch);
  if (e.checkChannels !== undefined) out.checkChannels = e.checkChannels;
  if (e.onchain !== undefined) out.onchain = e.onchain;
  return out;
}

// ---- module --------------------------------------------------------------------

interface Running {
  engine: Promise<PoolEngine>;
  timer?: NodeJS.Timeout;
}

export interface AmmModuleOptions {
  clock?: Clock;
  routeOptions?: RouteOptions;
  /**
   * Start an internal ticker in init. Default true for standalone use; the rgb402 host calls
   * onTick itself (never overlapping per covenant) and mounts these modules with selfTick: false.
   */
  selfTick?: boolean;
}

const FORWARDED_KEY = "amm.forwardedSeq";

export function ammModule(kind: "cpmm" | "launch" | "nav", opts: AmmModuleOptions = {}): CovenantModuleLike & {
  engineFor(ctx: CovenantContextLike): Promise<PoolEngine>;
  stop(ctx: CovenantContextLike): Promise<void>;
} {
  const running = new Map<string, Running>();
  const clock = opts.clock ?? systemClock;

  function start(ctx: CovenantContextLike): Running {
    let r = running.get(ctx.id);
    if (r) return r;
    const engine = (async () => {
      const p = ctx.params as AmmParams;
      const path = ctx.dataDir ? join(ctx.dataDir, "amm.sqlite") : ":memory:";
      if (!ctx.dataDir) ctx.log("WARNING: host gave no dataDir; amm state is in memory and NOT crash-safe");
      const store = new Store(path, ctx.id);
      const forwardEvent = (e: { seq: number; hash: string; type: string; poolId: string | null }) => {
        ctx.commit({ type: `amm.${e.type}`, ammSeq: e.seq, ammHead: e.hash, poolId: e.poolId });
        ctx.kv.set(FORWARDED_KEY, e.seq);
      };
      const eng = new PoolEngine({
        scope: ctx.id,
        store,
        rln: rlnFromGated(ctx.rln),
        clock,
        log: (m, meta) => ctx.log(meta ? `${m} ${JSON.stringify(meta)}` : m),
        phase: () => ctx.phase(),
        onEvent: forwardEvent,
        config: engineConfig(p),
      });
      // host chain catch-up after a crash between the amm commit and ctx.commit
      const done = ctx.kv.get<number>(FORWARDED_KEY) ?? 0;
      for (const e of store.events(done + 1, 100_000)) forwardEvent(e);
      await eng.createPool({ kind, assetA: p.assetA, assetB: p.assetB, params: p.params });
      return eng;
    })();
    r = { engine };
    running.set(ctx.id, r);
    return r;
  }

  return {
    kind,
    codeHash: AMM_CODE_HASH,
    paramsSchema: ammParamsSchema(kind),
    async init(ctx) {
      const r = start(ctx);
      const eng = await r.engine;
      if (opts.selfTick !== false && !r.timer) {
        const ms = (ctx.params as AmmParams).engine?.tickMs ?? 2_000;
        r.timer = setInterval(() => void eng.tick().catch((e) => ctx.log(`tick failed: ${String(e)}`)), ms);
        r.timer.unref();
      }
    },
    routes(app, ctx) {
      // the host mounts routes before init(); resolve the engine lazily
      ammRoutes(app, () => start(ctx).engine, opts.routeOptions);
    },
    async onTick(ctx) {
      await (await start(ctx).engine).tick();
    },
    engineFor(ctx) {
      return start(ctx).engine;
    },
    async stop(ctx) {
      const r = running.get(ctx.id);
      if (!r) return;
      if (r.timer) clearInterval(r.timer);
      running.delete(ctx.id);
      (await r.engine).store.close();
    },
  };
}

export const cpmmCovenant = ammModule("cpmm");
export const launchCovenant = ammModule("launch");
export const navCovenant = ammModule("nav");

/**
 * A host ruleset for an amm covenant: exactly the RLN actions the engine
 * performs, payouts to any invoice (users name their own), exits kept open
 * during lease wind-down. Tighten maxPerTx / window per deployment.
 */
export function ammRuleset(input: {
  kind: "cpmm" | "launch" | "nav";
  name: string;
  params: AmmParams;
  graceSeconds?: number;
  maxPerTx?: string;
}): Record<string, unknown> {
  const assets = [input.params.assetA, input.params.assetB].filter((x): x is string => typeof x === "string");
  const lim = input.maxPerTx ? { maxPerTx: input.maxPerTx } : {};
  return {
    kind: input.kind,
    version: 1,
    name: input.name,
    params: input.params,
    policy: {
      rules: [
        // the maker leg we pay out: a pool asset, or (launch/nav) the token this covenant issues
        input.kind === "cpmm" ? { action: "rln.swap.maker", assets, ...lim } : { action: "rln.swap.maker", ...lim },
        { action: "rln.sendrgb", destinations: { any: true }, ...lim },
        { action: "rln.issue" },
        ...(input.kind === "launch" ? [] : [{ action: "rln.inflate" }]),
      ],
    },
    lease: { graceSeconds: input.graceSeconds ?? 7 * 86_400, exitActions: ["rln.sendrgb"] },
  };
}

