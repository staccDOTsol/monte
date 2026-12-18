// Until the producer supplies finalized, classified receipt totals, the legacy
// LIVE_OK log is not evidence of USD received. Keep raw snapshots in storage,
// but never publish estimates from that log as earnings or derived rates.
// The same rule on monte fill records is monte_post_trade::verified_fee_quote:
// a fee total is published only when every fill names its transaction.
const unavailableCards = new Set(['twa','pnl-revenue','pnl-net','pnl-profit','split']);
export function publicSnapshot(raw: string): string {
  let s: any;
  try { s = JSON.parse(raw); } catch { return '{}'; }
  if (!s || typeof s !== 'object' || Array.isArray(s)) return '{}';
  if (Object.keys(s).length === 0) return '{}';
  s.revenueIntegrity = {
    status: 'unreconciled',
    reason: 'Harvest estimates are not verified proceeds; receipt reconciliation required.',
  };
  const clear = (name: string, keys: string[]) => {
    if (s[name] && typeof s[name] === 'object') for (const k of keys) s[name][k] = null;
  };
  clear('target', ['realizedUsd','realized6','accruedUsd','pct']);
  clear('reconcile', ['incomeHeadlineUsd']);
  clear('pnl', ['revenueUsd','pnlUsd','profitUsd']);
  if (s.pnl) s.pnl.basis = 'Revenue unreconciled. Cost and inventory estimates do not establish profit.';
  clear('pnlTwa', ['revenuePerHr','pnlPerHr','profitPerHr']);
  if (s.pnlTwa) s.pnlTwa.reliable = false;
  clear('rates', ['usdPerHour','spotUsdPerHour','usdPerHourTwa','usdPerMin','usdPerMinTwa','harvestsPerMin']);
  if (s.rates?.twa) for (const k of Object.keys(s.rates.twa)) s.rates.twa[k] = null;
  if (Array.isArray(s.strategys)) s.strategys = s.strategys.map((c: any) => unavailableCards.has(c?.id) ? {
    ...c, value: null, evUsd: null, unitLabel:'UNRECONCILED', label:
      c.id === 'pnl-revenue' ? 'REVENUE' : c.label, state:'idle',
    sub:[{k:'basis',v:'Awaiting verified receipts'}],
  } : c);
  return JSON.stringify(s);
}

