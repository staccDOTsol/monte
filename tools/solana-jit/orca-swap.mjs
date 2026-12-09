// Confirmed Whirlpool swap classifier.
// Extracted from ~/perps/jit-metrics/scripts/discover-orca-jit-targets.mjs.
// The survey script's RPC client, live searcher address, and main() are not
// included. This file never signs or submits a transaction.

const WHIRLPOOL_PROGRAM = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc';

function whirlpoolInstructionNames(logs) {
  const names = [];
  const stack = [];
  for (const line of logs ?? []) {
    const invoke = /^Program (\S+) invoke \[(\d+)\]$/.exec(line);
    if (invoke) {
      stack.length = Number(invoke[2]) - 1;
      stack.push(invoke[1]);
      continue;
    }
    const instruction = /^Program log: Instruction: (\w+)/.exec(line);
    if (instruction && stack.at(-1) === WHIRLPOOL_PROGRAM) names.push(instruction[1]);
    const done = /^Program (\S+) (?:success|failed:.*)$/.exec(line);
    if (done && stack.at(-1) === done[1]) stack.pop();
  }
  return names;
}

function tokenAmountAt(balances, index, mint) {
  const matches = (balances ?? []).filter(b => b.accountIndex === index && b.mint === mint);
  if (matches.length !== 1) return null;
  const raw = matches[0].uiTokenAmount?.amount;
  return typeof raw === 'string' && /^\d+$/.test(raw) ? BigInt(raw) : null;
}

export function classifyOrcaPoolSwap(tx, pool) {
  if (!tx?.meta || tx.meta.err) return { kind: 'failed' };
  const names = whirlpoolInstructionNames(tx.meta.logMessages);
  const swaps = names.filter(name => /^Swap(?:V2|2)?$/.test(name));
  if (!swaps.length) return { kind: 'nonSwap' };
  if (swaps.length !== 1 || names.some(name => /Liquidity|Position/i.test(name))) {
    return { kind: 'mixed' };
  }
  const keys = tx.transaction?.message?.accountKeys ?? [];
  const key = item => typeof item === 'string' ? item : String(item?.pubkey ?? '');
  const vaultA = keys.findIndex(item => key(item) === pool.tokenVaultA);
  const vaultB = keys.findIndex(item => key(item) === pool.tokenVaultB);
  if (vaultA < 0 || vaultB < 0 || vaultA === vaultB) return { kind: 'missingVault' };
  const preA = tokenAmountAt(tx.meta.preTokenBalances, vaultA, pool.tokenMintA);
  const postA = tokenAmountAt(tx.meta.postTokenBalances, vaultA, pool.tokenMintA);
  const preB = tokenAmountAt(tx.meta.preTokenBalances, vaultB, pool.tokenMintB);
  const postB = tokenAmountAt(tx.meta.postTokenBalances, vaultB, pool.tokenMintB);
  if ([preA, postA, preB, postB].some(v => v === null)) return { kind: 'missingBalance' };
  const deltaA = postA - preA;
  const deltaB = postB - preB;
  if (deltaA > 0n && deltaB < 0n) return { kind: 'AtoB', feePayer: key(keys[0]) };
  if (deltaA < 0n && deltaB > 0n) return { kind: 'BtoA', feePayer: key(keys[0]) };
  return { kind: 'ambiguous' };
}
