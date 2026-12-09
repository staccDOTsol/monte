import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminRouteAccess, parseHouseSwapAmount } from './aggregator-safety.mjs';

test('execution routes require explicit enablement and bearer authorization', () => {
  assert.equal(adminRouteAccess(undefined, 'test-only-token', 'Bearer test-only-token'), 'disabled');
  assert.equal(adminRouteAccess('1', undefined, 'Bearer test-only-token'), 'disabled');
  assert.equal(adminRouteAccess('1', 'test-only-token', ''), 'unauthorized');
  assert.equal(adminRouteAccess('1', 'test-only-token', 'Bearer another-token'), 'unauthorized');
  assert.equal(adminRouteAccess('1', 'test-only-token', 'Bearer test-only-token'), 'authorized');
});

test('house swap cap uses the input mint decimals', () => {
  assert.equal(parseHouseSwapAmount('0.5', 9), 500_000_000n);
  assert.equal(parseHouseSwapAmount('0.5', 6), 500_000n);
  assert.equal(parseHouseSwapAmount('0.000001', 6), 1n);
  assert.throws(() => parseHouseSwapAmount('0.500000001', 9), /maximum 0.5/);
  assert.throws(() => parseHouseSwapAmount('500', 9), /maximum 0.5/);
});

test('house swap rejects ambiguous amounts and unknown precision', () => {
  for (const amount of ['0', '-1', '1e-3', 'NaN', 'Infinity', '0.0000001']) {
    assert.throws(() => parseHouseSwapAmount(amount, 6));
  }
  assert.throws(() => parseHouseSwapAmount('0.1', undefined), /unknown input token decimals/);
});

