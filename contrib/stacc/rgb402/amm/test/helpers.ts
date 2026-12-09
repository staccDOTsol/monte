import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PoolEngine, type EngineConfig } from "../src/engine/engine.js";
import { Store } from "../src/store/db.js";
import { FakeRln } from "../src/settlement/rln/fake.js";
import { ManualClock } from "../src/util/lane.js";
import type { EngineEvent } from "../src/pools/types.js";

export const A = "rgb:AAAAAAAAAAAAAAAA";
export const B = "rgb:BBBBBBBBBBBBBBBB";
export const SCOPE = "c0ffee".repeat(10) + "abcd";
export const TAKER = "03" + "11".repeat(32);

export function tmpDb(): string {
  return join(mkdtempSync(join(tmpdir(), "amm-test-")), "amm.sqlite");
}

export interface Harness {
  engine: PoolEngine;
  rln: FakeRln;
  clock: ManualClock;
  store: Store;
  path: string;
  events: EngineEvent[];
  phase: { value: "active" | "grace" | "wind-down" };
  reopen(): Harness;
}

export function harness(opts: { path?: string; config?: Partial<EngineConfig>; rln?: FakeRln; clock?: ManualClock } = {}): Harness {
  const clock = opts.clock ?? new ManualClock();
  const rln = opts.rln ?? new FakeRln(clock);
  const path = opts.path ?? tmpDb();
  const store = new Store(path, SCOPE);
  const events: EngineEvent[] = [];
  const phase = { value: "active" as "active" | "grace" | "wind-down" };
  const engine = new PoolEngine({
    scope: SCOPE,
    store,
    rln,
    clock,
    phase: () => phase.value,
    onEvent: (e) => events.push(e),
    config: { checkChannels: false, floatBatch: 1_000_000n, ...opts.config },
  });
  const h: Harness = {
    engine,
    rln,
    clock,
    store,
    path,
    events,
    phase,
    reopen() {
      store.close();
      return harness({ path, config: opts.config, rln, clock });
    },
  };
  return h;
}

/** A CPMM pool A/B seeded through the real deposit path. */
export async function seededCpmm(h: Harness, amountA = 1_000_000_000n, amountB = 2_000_000_000n) {
  const pool = await h.engine.createPool({ kind: "cpmm", assetA: A, assetB: B, params: { tradeFeeRate: "2500", protocolFeeRate: "120000", fundFeeRate: "40000" } });
  const lpInv = h.rln.userInvoice(pool.shareAssetId);
  const { op } = await h.engine.openCpmmAdd({
    poolId: pool.id,
    amountA,
    amountB,
    minLp: 1n,
    lpInvoice: lpInv,
    refundInvoiceA: h.rln.userInvoice(A),
    refundInvoiceB: h.rln.userInvoice(B),
  });
  h.rln.externalPay(op.legs[0]!.invoice, Number(amountA));
  h.rln.externalPay(op.legs[1]!.invoice, Number(amountB));
  await h.engine.tick();
  return { pool: h.engine.getPool(pool.id), op: h.engine.getOp(op.id), lpInv };
}

