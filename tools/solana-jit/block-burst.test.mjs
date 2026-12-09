import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateNextBlockHeuristics, matchParsedTransactions } from './block-burst.mjs';

test('RPC batch replies are joined by first signature, not response order', () => {
  const requests = [{ signature: 'first' }, { signature: 'second' }];
  const replies = [
    { transaction: { signatures: ['second'] }, slot: 2 },
    { transaction: { signatures: ['first'] }, slot: 1 },
  ];
  assert.deepEqual(matchParsedTransactions(requests, replies).map(x => x.slot), [1, 2]);
});

test('prior produced-block burst predicts only later external swaps', () => {
  const blocks = [100, 102, 103, 105, 106, 109, 110, 112];
  const events = [
    { slot: 103, feePayer: 'a', direction: 'AtoB' },
    { slot: 105, feePayer: 'b', direction: 'AtoB' },
    { slot: 105, feePayer: 'c', direction: 'BtoA' },
    { slot: 106, feePayer: 'd', direction: 'AtoB' },
  ];
  const result = evaluateNextBlockHeuristics(blocks, events);
  assert.equal(result.baseline.predictions, 4);
  assert.equal(result.baseline.hits, 1);
  assert.equal(result.afterAnySwap.predictions, 2);
  assert.equal(result.afterAnySwap.hits, 1);
  assert.equal(result.diverseBurst.predictions, 3);
  assert.equal(result.diverseBurst.hits, 1);
  assert.equal(result.diverseBurst.differentPayerHits, 1);
  assert.equal(result.immediateDiverseBurst.predictions, 1);
  assert.equal(result.immediateDiverseBurst.hits, 1);
  assert.deepEqual(result.immediateDiverseBurst.examples[0], {
    signalSlot: 105, targetSlot: 106, hit: true, nextSwapCount: 1,
  });
});

test('shared venue signal can be checked against one target venue', () => {
  const blocks = [1, 2, 3, 4, 5, 6];
  const allVenueEvents = [
    { slot: 3, feePayer: 'orca' },
    { slot: 4, feePayer: 'meteora' },
    { slot: 5, feePayer: 'raydium' },
  ];
  const onlyRaydium = allVenueEvents.filter(x => x.feePayer === 'raydium');
  const result = evaluateNextBlockHeuristics(blocks, allVenueEvents, onlyRaydium);
  assert.equal(result.diverseBurst.predictions, 2);
  assert.equal(result.diverseBurst.hits, 1);
  assert.equal(result.observedOutcomeSwaps, 1);
});

