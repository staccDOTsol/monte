// Next-block heuristics for already-classified swap events.
// Extracted from ~/perps/jit-metrics/scripts/analyze-ecosystem-block-bursts.mjs.
// The original script's live searcher address, pool inventory, and RPC client
// are not included.

function sumNumeric(values) {
  return values.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
}

function wilson95(hits, total) {
  if (!total) return null;
  const z = 1.96, z2 = z * z, p = hits / total, denominator = 1 + z2 / total;
  const centre = (p + z2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt(p * (1 - p) / total + z2 / (4 * total * total)) / denominator;
  return { low: Math.max(0, centre - margin), high: Math.min(1, centre + margin) };
}

function countOutcome(events, nextSlot, priorPayers) {
  const next = events.get(nextSlot) ?? [];
  return {
    hit: next.length > 0,
    externalDifferentPayerHit: next.some(e => !priorPayers.has(e.feePayer)),
    nextSwapCount: next.length,
    nextUsdcNotionalUsdProxy: sumNumeric(next.map(e => e.usdcSideNotionalUsdProxy)),
    nextNominalBaseFeeUsdProxy: sumNumeric(next.map(e => e.nominalBaseFeeUsdProxy)),
  };
}

export function evaluateNextBlockHeuristics(producedSlots, swapEvents, outcomeSwapEvents = swapEvents) {
  const blocks = [...new Set(producedSlots)].sort((a, b) => a - b);
  const bySlot = source => {
    const map = new Map();
    for (const event of source) {
      if (!map.has(event.slot)) map.set(event.slot, []);
      map.get(event.slot).push(event);
    }
    return map;
  };
  const signals = bySlot(swapEvents), outcomes = bySlot(outcomeSwapEvents);
  const rows = [];
  for (let i = 3; i < blocks.length - 1; i++) {
    const previousThree = blocks.slice(i - 2, i + 1).flatMap(slot => signals.get(slot) ?? []);
    const current = signals.get(blocks[i]) ?? [];
    const priorPayers = new Set(previousThree.map(e => e.feePayer));
    const outcome = countOutcome(outcomes, blocks[i + 1], priorPayers);
    rows.push({
      signalSlot: blocks[i], targetSlot: blocks[i + 1],
      previousThreeSwaps: previousThree.length,
      previousThreePayers: priorPayers.size,
      lastBlockSwaps: current.length,
      lastBlockPayers: new Set(current.map(e => e.feePayer)).size,
      lastBlockDirection: current.length === 1 ? current[0].direction : null,
      ...outcome,
    });
  }
  const summarize = (filter, sourceRows = rows) => {
    const subset = sourceRows.filter(filter);
    const hits = subset.filter(x => x.hit).length;
    const differentPayerHits = subset.filter(x => x.externalDifferentPayerHit).length;
    return { predictions: subset.length, hits, differentPayerHits,
      hitRate: subset.length ? hits / subset.length : null,
      hitRateWilson95: wilson95(hits, subset.length),
      differentPayerHitRate: subset.length ? differentPayerHits / subset.length : null,
      targetUsdcNotionalUsdProxy: sumNumeric(subset.map(x => x.nextUsdcNotionalUsdProxy)),
      targetNominalBaseFeeUsdProxy: sumNumeric(subset.map(x => x.nextNominalBaseFeeUsdProxy)),
      examples: subset.slice(0, 5).map(x => ({ signalSlot: x.signalSlot,
        targetSlot: x.targetSlot, hit: x.hit, nextSwapCount: x.nextSwapCount })) };
  };
  const baseline = summarize(() => true);
  const afterAnySwap = summarize(x => x.lastBlockSwaps >= 1);
  const diverseBurst = summarize(x => x.previousThreeSwaps >= 2 && x.previousThreePayers >= 2);
  const immediateDiverseBurst = summarize(x => x.lastBlockSwaps >= 2 && x.lastBlockPayers >= 2);
  const ratio = metric => metric.hitRate === null || baseline.hitRate === 0 ? null
    : metric.hitRate / baseline.hitRate;
  const split = Math.floor(rows.length * 0.7);
  const chronological = [
    ['earlier70Percent', rows.slice(0, split)],
    ['later30Percent', rows.slice(split)],
  ].map(([label, sample]) => ({ label, producedBlockPredictions: sample.length,
    baseline: summarize(() => true, sample),
    afterAnySwap: summarize(x => x.lastBlockSwaps >= 1, sample),
    diverseBurst: summarize(x => x.previousThreeSwaps >= 2 && x.previousThreePayers >= 2, sample),
    immediateDiverseBurst: summarize(x => x.lastBlockSwaps >= 2 && x.lastBlockPayers >= 2, sample),
  }));
  return {
    producedBlocks: blocks.length,
    observedSignalSwaps: swapEvents.length,
    observedOutcomeSwaps: outcomeSwapEvents.length,
    blockSpan: blocks.length ? { oldest: blocks[0], newest: blocks.at(-1) } : null,
    baseline, afterAnySwap: { ...afterAnySwap, liftVsBaseline: ratio(afterAnySwap) },
    diverseBurst: { ...diverseBurst, liftVsBaseline: ratio(diverseBurst) },
    immediateDiverseBurst: { ...immediateDiverseBurst,
      liftVsBaseline: ratio(immediateDiverseBurst) },
    chronological,
  };
}

export function matchParsedTransactions(requested, responses) {
  const bySignature = new Map((responses ?? []).filter(Boolean).map(tx =>
    [tx.transaction?.signatures?.[0], tx]));
  return requested.map(sig => bySignature.get(sig.signature) ?? null);
}
