import { expect, test } from 'bun:test'
import { ceil, grossReceipt, positionAmounts, restoreBudget, tickSqrt, unit } from './flagship_math'
test('matches Orca signed Q64 endpoint vectors', () => {
  expect(tickSqrt(-443636)).toBe(4295048016n)
  expect(tickSqrt(-1)).toBe(18445821805675392311n)
  expect(tickSqrt(0)).toBe(1n << 64n)
  expect(tickSqrt(443636)).toBe(79226673515401279992447579055n)
})
test('one cash cap covers all price ratios, accrued NAV, transfer fees, ceiling and temporary rent', () => {
  const lower = tickSqrt(-11648), upper = tickSqrt(-11008), l = 112003929923n, nav = 2_950_000_000n
  for (const bps of [0, 1, 500, 1999]) {
    const max = restoreBudget(lower, upper, l, nav, bps, 3000000n, 11000n)
    for (let i = 0n; i <= 1000n; i++) {
      const { a, b } = positionAmounts(lower, upper, lower + (upper - lower) * i / 1000n, l, true)
      for (const feeCap of [0n, 1_000_000n, (1n << 64n) - 1n]) {
        expect(a + ceil(grossReceipt(b, bps, feeCap) * nav, unit) + 3000000n + 11000n <= max).toBe(true)
      }
    }
  }
})
test('fee rounding, cap and withdrawal minimum at band endpoints', () => {
  expect(grossReceipt(1n, 500, 10000n)).toBe(2n)
  expect(grossReceipt(10000n, 500, 10n)).toBe(10010n)
  const lo = tickSqrt(-32), hi = tickSqrt(32)
  expect(positionAmounts(lo, hi, lo - 1n, 123456n, false).b).toBe(0n)
  expect(positionAmounts(lo, hi, hi + 1n, 123456n, false).a).toBe(0n)
})

