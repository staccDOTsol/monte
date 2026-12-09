// Classify a completed CLMM swap from the pool vaults' raw token balances.
// This is historical-flow measurement, not a pending-order or profit signal.
export const RAYDIUM_CLMM_PROGRAM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';

function keyString(key) {
  return typeof key === 'string' ? key : String(key?.pubkey ?? '');
}

function raydiumInstructionNames(logs) {
  const names = [];
  const stack = [];
  for (const line of logs ?? []) {
    const invoke = /^Program (\S+) invoke \[(\d+)\]$/.exec(line);
    if (invoke) {
      const depth = Number(invoke[2]);
      stack.length = depth - 1;
      stack.push(invoke[1]);
      continue;
    }
    const instruction = /^Program log: Instruction: (\w+)/.exec(line);
    if (instruction && stack.at(-1) === RAYDIUM_CLMM_PROGRAM) {
      names.push(instruction[1]);
    }
    const done = /^Program (\S+) (?:success|failed:.*)$/.exec(line);
    if (done && stack.at(-1) === done[1]) stack.pop();
  }
  return names;
}

function amountAt(balances, index, mint) {
  const matches = (balances ?? []).filter(b => b.accountIndex === index && b.mint === mint);
  if (matches.length !== 1) return null;
  const raw = matches[0].uiTokenAmount?.amount;
  return typeof raw === 'string' && /^\d+$/.test(raw) ? BigInt(raw) : null;
}

export function classifyPoolTransaction(tx, pool) {
  if (!tx?.meta || tx.meta.err) return { kind: 'failed' };
  const names = raydiumInstructionNames(tx.meta.logMessages);
  const swapCount = names.filter(name => /^Swap\w*$/.test(name)).length;
  if (!swapCount) return { kind: 'non_swap' };
  if (swapCount !== 1 || names.some(name => /Liquidity|Position/i.test(name))) {
    return { kind: 'mixed' };
  }
  const keys = tx.transaction?.message?.accountKeys ?? [];
  const index0 = keys.findIndex(key => keyString(key) === pool.tokenVault0);
  const index1 = keys.findIndex(key => keyString(key) === pool.tokenVault1);
  if (index0 < 0 || index1 < 0 || index0 === index1) return { kind: 'missing_vault' };
  const pre0 = amountAt(tx.meta.preTokenBalances, index0, pool.tokenMint0);
  const post0 = amountAt(tx.meta.postTokenBalances, index0, pool.tokenMint0);
  const pre1 = amountAt(tx.meta.preTokenBalances, index1, pool.tokenMint1);
  const post1 = amountAt(tx.meta.postTokenBalances, index1, pool.tokenMint1);
  if ([pre0, post0, pre1, post1].some(value => value === null)) {
    return { kind: 'missing_balance' };
  }
  const delta0 = post0 - pre0;
  const delta1 = post1 - pre1;
  let direction;
  if (delta0 > 0n && delta1 < 0n) direction = 'mint0_to_mint1';
  else if (delta0 < 0n && delta1 > 0n) direction = 'mint1_to_mint0';
  else return { kind: 'ambiguous' };
  return {
    kind: 'classified',
    direction,
    feePayer: keyString(keys[0]),
    inputVaultDeltaRaw: (direction === 'mint0_to_mint1' ? delta0 : delta1).toString(),
    outputVaultDeltaRaw: (direction === 'mint0_to_mint1' ? -delta1 : -delta0).toString(),
  };
}

