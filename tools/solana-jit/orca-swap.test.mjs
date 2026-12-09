import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyOrcaPoolSwap } from './orca-swap.mjs';

const program = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc';
const pool = {
  tokenMintA: 'mintA', tokenMintB: 'mintB',
  tokenVaultA: 'vaultA', tokenVaultB: 'vaultB',
};

function balance(accountIndex, mint, amount) {
  return { accountIndex, mint, uiTokenAmount: { amount: String(amount) } };
}

function transaction({ instruction = 'SwapV2', before = [100n, 100n], after = [110n, 91n],
  extraInstructions = [] } = {}) {
  return {
    transaction: { message: { accountKeys: ['payer', 'vaultA', 'vaultB'] } },
    meta: {
      err: null,
      logMessages: [`Program ${program} invoke [1]`,
        `Program log: Instruction: ${instruction}`,
        ...extraInstructions.map(name => `Program log: Instruction: ${name}`),
        `Program ${program} success`],
      preTokenBalances: [balance(1, 'mintA', before[0]), balance(2, 'mintB', before[1])],
      postTokenBalances: [balance(1, 'mintA', after[0]), balance(2, 'mintB', after[1])],
    },
  };
}

test('classifies a confirmed Whirlpool swap from both vault balance deltas', () => {
  assert.deepEqual(classifyOrcaPoolSwap(transaction(), pool), { kind: 'AtoB', feePayer: 'payer' });
  assert.deepEqual(classifyOrcaPoolSwap(transaction({ after: [91n, 110n] }), pool),
    { kind: 'BtoA', feePayer: 'payer' });
});

test('does not treat unrelated pool references or position changes as eligible swaps', () => {
  assert.equal(classifyOrcaPoolSwap(transaction({ instruction: 'IncreaseLiquidityV2' }), pool).kind, 'nonSwap');
  assert.equal(classifyOrcaPoolSwap(transaction({ extraInstructions: ['IncreaseLiquidityV2'] }), pool).kind, 'mixed');
  assert.equal(classifyOrcaPoolSwap(transaction({ after: [100n, 100n] }), pool).kind, 'ambiguous');
});

