// Orca Whirlpool tick_math bit multipliers, matching the on-chain Q96/Q64 shifts.
const positive = [
  79232123823359799118286999567n,
  79236085330515764027303304731n,
  79244008939048815603706035061n,
  79259858533276714757314932305n,
  79291567232598584799939703904n,
  79355022692464371645785046466n,
  79482085999252804386437311141n,
  79736823300114093921829183326n,
  80248749790819932309965073892n,
  81282483887344747381513967011n,
  83390072131320151908154831281n,
  87770609709833776024991924138n,
  97234110755111693312479820773n,
  119332217159966728226237229890n,
  179736315981702064433883588727n,
  407748233172238350107850275304n,
  2098478828474011932436660412517n,
  55581415166113811149459800483533n,
  38992368544603139932233054999993551n,
]
const negative = [
  18445821805675392311n,
  18444899583751176498n,
  18443055278223354162n,
  18439367220385604838n,
  18431993317065449817n,
  18417254355718160513n,
  18387811781193591352n,
  18329067761203520168n,
  18212142134806087854n,
  17980523815641551639n,
  17526086738831147013n,
  16651378430235024244n,
  15030750278693429944n,
  12247334978882834399n,
  8131365268884726200n,
  3584323654723342297n,
  696457651847595233n,
  26294789957452057n,
  37481735321082n,
]
const q64 = 1n << 64n
export const unit = 1_000_000_000n
export const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d
export const max = (a: bigint, b: bigint) => a > b ? a : b
export function tickSqrt(tick: number) {
  if (!Number.isInteger(tick) || Math.abs(tick) > 443636) throw Error('Invalid Whirlpool tick')
  const up = tick >= 0, bits = up ? 96n : 64n
  let value = 1n << bits
  for (const [i, multiplier] of (up ? positive : negative).entries()) {
    if (Math.abs(tick) & (1 << i)) value = value * multiplier >> bits
  }
  return up ? value >> 32n : value
}
export function positionAmounts(lo: bigint, hi: bigint, price: bigint, liquidity: bigint, roundUp: boolean) {
  if (hi <= lo || lo <= 0n || liquidity <= 0n) throw Error('Invalid liquidity band')
  const s = price < lo ? lo : price > hi ? hi : price
  const divide = roundUp ? ceil : (n: bigint, d: bigint) => n / d
  return { a: divide(liquidity * (hi - s) * q64, s * hi), b: divide(liquidity * (s - lo), q64) }
}
export function grossReceipt(net: bigint, bps: number, cap: bigint) {
  if (!Number.isInteger(bps) || bps < 0 || bps >= 10000) throw Error('Unsupported receipt fee')
  const gross = ceil(net * 10000n, 10000n - BigInt(bps))
  return gross - net > cap ? net + cap : gross
}
export function restoreBudget(
  lo: bigint,
  hi: bigint,
  liquidity: bigint,
  navCeiling: bigint,
  feeBps: number,
  transientRent: bigint,
  transactionFee: bigint,
) {
  // Ignore transfer-fee cap for a linear upper bound. The value of A(s)+NAV*B(s)
  // is convex in sqrtPrice; the largest value occurs at one endpoint of the fixed band.
  const allA = positionAmounts(lo, hi, lo, liquidity, true).a
  const allB = positionAmounts(lo, hi, hi, liquidity, true).b
  const toroCost = (n: bigint) => ceil(ceil(n * 10000n, 10000n - BigInt(feeBps)) * navCeiling, unit)
  const rounding = 1n + toroCost(2n) + 1n
  return max(allA, toroCost(allB)) + rounding + transientRent + transactionFee
}

