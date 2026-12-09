import assert from 'node:assert/strict';
import { publicSnapshot } from './revenue-integrity.ts';

const raw = JSON.stringify({
  target: { realizedUsd: 12.5, pct: 10, targetUsd: 1 },
  pnl: { revenueUsd: 3, costUsd: 1, pnlUsd: 2, profitUsd: 4 },
  pnlTwa: { revenuePerHr: 1, profitPerHr: 2, reliable: true },
  reconcile: { incomeHeadlineUsd: 9 },
  rates: { usdPerHour: 9, txsPerMin: 1, twa: { m1: 2, h1: 3 } },
  strategys: [
    { id: 'pnl-revenue', label: 'REVENUE · X', value: 3, evUsd: 1, state: 'live', unitLabel: 'USD', sub: [] },
    { id: 'arb-inducer', label: 'ARB INDUCER', value: 7, state: 'live', sub: [{ k: 'nudges', v: 1 }] },
  ],
});

const out = JSON.parse(publicSnapshot(raw));
assert.equal(out.revenueIntegrity.status, 'unreconciled');
assert.equal(out.target.realizedUsd, null);
assert.equal(out.target.pct, null);
assert.equal(out.target.targetUsd, 1);
assert.equal(out.pnl.revenueUsd, null);
assert.equal(out.pnl.pnlUsd, null);
assert.equal(out.pnl.profitUsd, null);
assert.equal(out.pnl.costUsd, 1);
assert.equal(out.pnl.basis, 'Revenue unreconciled. Cost and inventory estimates do not establish profit.');
assert.equal(out.pnlTwa.reliable, false);
assert.equal(out.pnlTwa.profitPerHr, null);
assert.equal(out.reconcile.incomeHeadlineUsd, null);
assert.equal(out.rates.usdPerHour, null);
assert.equal(out.rates.txsPerMin, 1);
assert.equal(out.rates.twa.m1, null);
assert.equal(out.rates.twa.h1, null);
assert.equal(out.strategys[0].value, null);
assert.equal(out.strategys[0].evUsd, null);
assert.equal(out.strategys[0].state, 'idle');
assert.equal(out.strategys[0].unitLabel, 'UNRECONCILED');
assert.equal(out.strategys[0].label, 'REVENUE');
assert.equal(out.strategys[1].id, 'arb-inducer');
assert.equal(out.strategys[1].value, 7);
assert.equal(out.strategys[1].label, 'ARB INDUCER');

assert.equal(publicSnapshot('not-json'), '{}');
assert.equal(publicSnapshot('{}'), '{}');
assert.equal(publicSnapshot('[]'), '{}');
assert.equal(publicSnapshot('null'), '{}');

const worker = await import('node:fs/promises').then((fs) => fs.readFile(new URL('./index.ts', import.meta.url), 'utf8'));
for (const route of ['/ingest', '/latest', '/stats', '/m2', '/stream', '/ws']) {
  assert.ok(worker.includes(`'${route}'`) || worker.includes(`"${route}"`), route);
}
assert.ok(worker.includes('publicSnapshot'));

console.log('revenue-integrity ok');
