import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPoolTransaction, RAYDIUM_CLMM_PROGRAM } from './jit-flow-classifier.mjs';

const pool = { tokenMint0: 'mint0', tokenMint1: 'mint1', tokenVault0: 'vault0', tokenVault1: 'vault1' };
const balances = (a, b) => [
  { accountIndex: 1, mint: 'mint0', uiTokenAmount: { amount: String(a) } },
  { accountIndex: 2, mint: 'mint1', uiTokenAmount: { amount: String(b) } },
];
function tx(pre, post, instructions = ['SwapV2']) {
  return {
    meta: { err: null, preTokenBalances: balances(...pre), postTokenBalances: balances(...post), logMessages: [
      `Program ${RAYDIUM_CLMM_PROGRAM} invoke [1]`,
      ...instructions.map(name => `Program log: Instruction: ${name}`),
      `Program ${RAYDIUM_CLMM_PROGRAM} success`,
    ] },
    transaction: { message: { accountKeys: ['payer', 'vault0', 'vault1'] } },
  };
}
test('classifies both directions from exact vault raw balances', () => {
  const first = classifyPoolTransaction(tx([100n, 100n], [110n, 91n]), pool);
  assert.equal(first.kind, 'classified');
  assert.equal(first.direction, 'mint0_to_mint1');
  assert.equal(first.inputVaultDeltaRaw, '10');
  assert.equal(first.feePayer, 'payer');
  assert.equal(classifyPoolTransaction(tx([100n, 100n], [93n, 108n]), pool).direction, 'mint1_to_mint0');
});
test('rejects mixed LP changes, wrong program logs, and missing vault balances', () => {
  assert.equal(classifyPoolTransaction(tx([100n, 100n], [110n, 91n], ['SwapV2', 'IncreaseLiquidityV2']), pool).kind, 'mixed');
  const wrong = tx([100n, 100n], [110n, 91n]);
  wrong.meta.logMessages[0] = 'Program Other invoke [1]';
  assert.equal(classifyPoolTransaction(wrong, pool).kind, 'non_swap');
  const missing = tx([100n, 100n], [110n, 91n]);
  missing.meta.postTokenBalances.pop();
  assert.equal(classifyPoolTransaction(missing, pool).kind, 'missing_balance');
});

