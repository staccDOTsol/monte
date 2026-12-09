import { describe, expect, test } from 'bun:test'
import { calculateBlenderScenario } from '../functions/api/_blenderScenario'

describe('confirmed observations and explicit scenarios', () => {
  test('no position, APR, trade cost or zero delta is inferred from the mint fee', () => {
    const result = calculateBlenderScenario({}, 500)
    expect(result.resultType).toBe('mainnet_observations')
    expect(result.torosolT22FeeBps).toBe(500)
    for (const key of ['projectedNetAprPct', 'realizedAprPct', 'netDeltaBps', 'lpAllocation', 'equityAmount', 'fLpPct', 't22InboundFeeCost'] as const) {
      expect(result[key]).toBeNull()
    }
    expect(calculateBlenderScenario({}, null).torosolT22FeeBps).toBeNull()
  })
  test('computes only explicit assumptions and keeps negative short funding negative', () => {
    const input = { mode: 'cash_and_carry', equity: 10, leverage: 1, reserveBufferBps: 0, torosolT22FeeBps: 0, fundingAprPct: -10, torosolNavApyPct: 0 }
    const result = calculateBlenderScenario(input, null)
    expect(result.lpAllocation).toBe(5)
    expect(result.projectedNetAprPct).toBe(-5)
    expect(result.realizedAprPct).toBeNull()
    expect(calculateBlenderScenario({...input, fundingAprPct: undefined}, null).projectedNetAprPct).toBeNull()
    expect(calculateBlenderScenario({...input, torosolT22FeeBps: undefined}, 500).t22InboundFeeCost).toBeNull()
    expect(() => calculateBlenderScenario({...input, reserveBufferBps: -1}, null)).toThrow()
  })
})

