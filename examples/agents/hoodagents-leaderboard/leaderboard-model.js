export const emptyIndex = () => ({ version: 2, game: '', cursor: null, hash: null, keys: {}, rounds: {}, stale: [], totalKeys: '0', holders: '0', timestamp: '0' });

// History windows carry events only: the public RPC keeps contract state for about ten
// minutes, so storage is read once at the indexed head by applySnapshot. Rounds touched
// here are marked stale until that read.
export function applyWindow(previous, data) {
  if (previous.game && previous.game !== data.game) throw new Error('Game changed');
  if (previous.cursor && BigInt(data.fromBlock) !== BigInt(previous.cursor) + 1n) throw new Error('History is not contiguous');
  const next = structuredClone(previous);
  next.game = data.game;
  const stale = new Set(next.stale);
  for (const event of data.events) {
    if (event.name === 'KeyGranted') {
      const address = event.buyer.toLowerCase();
      next.keys[address] = (BigInt(next.keys[address] || '0') + BigInt(event.weight)).toString();
    }
    if (event.name === 'RoundFinalized') {
      const id = event.roundId;
      next.rounds[id] = { ...next.rounds[id], id, winner: event.winner.toLowerCase(), finalized: true, finalTx: event.tx, payouts: next.rounds[id]?.payouts || [] };
      stale.add(id);
    }
    if (event.name === 'PayoutSent' && Number(event.kind) === 3) {
      const id = event.roundId;
      const round = next.rounds[id] ||= { id, payouts: [] };
      round.payouts.push({ asset: event.asset.toLowerCase(), amount: event.amount, tx: event.tx });
      stale.add(id);
    }
    if (event.name === 'PayoutDeferred' && Number(event.kind) === 3) stale.add(event.roundId);
    // Retried payouts have no round ID in their event. Round storage read by applySnapshot is
    // authoritative for paid amounts; only unambiguous PayoutSent transactions are labelled by round.
  }
  next.stale = [...stale];
  next.cursor = data.blockNumber;
  next.hash = data.blockHash;
  next.timestamp = data.blockTimestamp;
  return next;
}

// Rounds whose storage must be reread: touched since the last snapshot, or still owed a payout.
export function roundsToVerify(index) {
  return [...new Set([...index.stale, ...pendingRounds(index)])];
}

export function applySnapshot(previous, data) {
  if (data.game !== previous.game) throw new Error('Game changed');
  if (BigInt(data.blockNumber) !== BigInt(previous.cursor)) throw new Error('Snapshot is not at the indexed block');
  const next = structuredClone(previous);
  for (const round of data.rounds) next.rounds[round.id] = { ...next.rounds[round.id], ...round, payouts: next.rounds[round.id]?.payouts || [] };
  const read = new Set(data.rounds.map((round) => round.id));
  next.stale = next.stale.filter((id) => !read.has(id));
  next.token = data.token;
  next.weth = data.weth;
  next.totalKeys = data.totalKeys;
  next.holders = data.holders;
  const indexedKeys = Object.values(next.keys).reduce((sum, value) => sum + BigInt(value), 0n);
  if (indexedKeys !== BigInt(data.totalKeys) || BigInt(Object.keys(next.keys).length) !== BigInt(data.holders)) throw new Error('Permanent key history does not reconcile with the contract');
  return next;
}

export function keyRanks(index) {
  return Object.entries(index.keys).map(([address, weight]) => ({ address, weight })).sort((a, b) => BigInt(a.weight) === BigInt(b.weight) ? a.address.localeCompare(b.address) : BigInt(a.weight) > BigInt(b.weight) ? -1 : 1);
}

export function winnerRanks(index) {
  const winners = {};
  for (const round of Object.values(index.rounds)) {
    if (!round.finalized) continue;
    const winner = winners[round.winner] ||= { address: round.winner, wins: 0, tokenPaid: 0n, wethPaid: 0n, rounds: [] };
    winner.wins += 1;
    winner.tokenPaid += BigInt(round.tokenPaid || '0');
    winner.wethPaid += BigInt(round.wethPaid || '0');
    winner.rounds.push(round);
  }
  return Object.values(winners).sort((a, b) => b.wins - a.wins || a.address.localeCompare(b.address));
}

export function pendingRounds(index) {
  return Object.values(index.rounds).filter((round) => BigInt(round.tokenPending || '0') > 0n || BigInt(round.wethPending || '0') > 0n).map((round) => round.id);
}

