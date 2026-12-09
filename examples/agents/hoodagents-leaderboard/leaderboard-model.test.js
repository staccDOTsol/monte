import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyIndex, applyWindow, applySnapshot, keyRanks, winnerRanks, pendingRounds, roundsToVerify } from './leaderboard-model.js';
const a = '0x1111111111111111111111111111111111111111';
const b = '0x2222222222222222222222222222222222222222';
const base = { game: a, fromBlock: '100', blockNumber: '102', blockHash: '0xabc', blockTimestamp: '500', events: [{ name: 'KeyGranted', buyer: a, weight: '80' }, { name: 'KeyGranted', buyer: b, weight: '20' }] };
const snapshot = { game: a, token: a, weth: b, blockNumber: '102', totalKeys: '100', holders: '2', rounds: [] };
test('permanent keys survive round changes and sum to the contract ledger', () => {
 const first = applySnapshot(applyWindow(emptyIndex(), base), snapshot);
 const window = applyWindow(first, { ...base, fromBlock: '103', blockNumber: '105', events: [{ name: 'KeyGranted', buyer: b, weight: '30' }, { name: 'RoundFinalized', roundId: '1', winner: a, tx: '0xwin' }] });
 assert.deepEqual(roundsToVerify(window), ['1']);
 const next = applySnapshot(window, { ...snapshot, blockNumber: '105', totalKeys: '130', rounds: [{ id: '1', winner: a, finalized: true, tokenPaid: '60', wethPaid: '6', tokenPending: '0', wethPending: '0' }] });
 assert.deepEqual(keyRanks(next), [{ address: a, weight: '80' }, { address: b, weight: '50' }]);
 assert.deepEqual(roundsToVerify(next), []);
 assert.equal(winnerRanks(next)[0].wins, 1);
 assert.equal(winnerRanks(next)[0].tokenPaid, 60n);
 assert.equal(first.keys[b], '20');
});
test('history windows read no state; one snapshot at the head reconciles all of them', () => {
 const first = applyWindow(emptyIndex(), { ...base, events: [...base.events, { name: 'RoundFinalized', roundId: '1', winner: a, tx: '0xwin' }] });
 const second = applyWindow(first, { ...base, fromBlock: '103', blockNumber: '110', events: [{ name: 'KeyGranted', buyer: b, weight: '5' }, { name: 'PayoutDeferred', roundId: '2', kind: '3' }] });
 assert.deepEqual(roundsToVerify(second), ['1', '2']);
 assert.equal(second.totalKeys, '0');
 const next = applySnapshot(second, { ...snapshot, blockNumber: '110', totalKeys: '105', rounds: [{ id: '1', winner: a, finalized: true, tokenPaid: '60', wethPaid: '6', tokenPending: '0', wethPending: '0' }] });
 assert.deepEqual(next.stale, ['2']);
 assert.equal(next.totalKeys, '105');
});
test('successful retry updates paid totals from storage without needing PayoutSent', () => {
 const window = applyWindow(emptyIndex(), { ...base, events: [...base.events, { name: 'RoundFinalized', roundId: '1', winner: a, tx: '0xwin' }] });
 const first = applySnapshot(window, { ...snapshot, rounds: [{ id: '1', winner: a, finalized: true, tokenPaid: '0', wethPaid: '0', tokenPending: '60', wethPending: '6' }] });
 assert.deepEqual(pendingRounds(first), ['1']);
 const retried = applyWindow(first, { ...base, fromBlock: '103', blockNumber: '106', events: [{ name: 'FailedPayoutRetried', recipient: a, success: true }] });
 assert.deepEqual(roundsToVerify(retried), ['1']);
 const next = applySnapshot(retried, { ...snapshot, blockNumber: '106', rounds: [{ id: '1', winner: a, finalized: true, tokenPaid: '60', wethPaid: '6', tokenPending: '0', wethPending: '0' }] });
 assert.deepEqual(pendingRounds(next), []);
 assert.equal(winnerRanks(next)[0].tokenPaid, 60n);
 assert.equal(winnerRanks(next)[0].wethPaid, 6n);
});
test('missing or duplicate history fails reconciliation rather than showing wrong ranks', () => {
 const window = applyWindow(emptyIndex(), base);
 assert.throws(() => applySnapshot(window, { ...snapshot, totalKeys: '101' }), /reconcile/);
 assert.throws(() => applySnapshot(window, { ...snapshot, holders: '3' }), /reconcile/);
 assert.throws(() => applyWindow(window, base), /contiguous/);
});
test('a snapshot must be read at the indexed block', () => {
 assert.throws(() => applySnapshot(applyWindow(emptyIndex(), base), { ...snapshot, blockNumber: '101' }), /indexed block/);
});

