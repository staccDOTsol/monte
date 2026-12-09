import { expect, test } from 'bun:test'
import { PublicKey } from '../functions/api/_sol'
import {
  applyPoolFee, estimateSanctumUnstakeFee, MIN_VALIDATOR_STAKE_LAMPORTS,
  parseSanctumReserveAccounts, parseStakePoolFees, preferLiquidReserve, selectWithdrawStakeSource,
} from '../functions/api/_sanctumReserve'

const key = (byte: number) => new PublicKey(new Uint8Array(32).fill(byte))
const validator = (n: number, active: bigint, transient = 0n) => ({
  voteAccount: key(n), activeStakeLamports: active, transientStakeLamports: transient,
  status: 0, lastUpdateEpoch: 1n, transientSeedSuffix: 0n, validatorSeedSuffix: 0,
})

test('stake pool charges its positive fractional fee even on one atom', () => {
  expect(applyPoolFee(1n, { numerator: 1n, denominator: 200n }).afterFeeTokens).toBe(0n)
  expect(applyPoolFee(201n, { numerator: 1n, denominator: 200n }).afterFeeTokens).toBe(199n)
  expect(applyPoolFee(200n, { numerator: 1n, denominator: 200n }).afterFeeTokens).toBe(199n)
})

test('auto quotes prefer the available native exit with the highest net, ties go to liquid reserve', () => {
  expect(preferLiquidReserve(10_000n, 10_801n)).toBe(false)
  expect(preferLiquidReserve(10_000n, 10_800n)).toBe(true)
  expect(preferLiquidReserve(11n, 10n)).toBe(true)
  expect(preferLiquidReserve(11n, 11n)).toBe(true)
  expect(preferLiquidReserve(null, 11n)).toBe(false)
  expect(preferLiquidReserve(10n, null)).toBe(true)
  expect(preferLiquidReserve(null, null)).toBe(false)
})

test('read preferred vote and both SOL authorities across variable stake pool options', () => {
  const data = Buffer.alloc(700)
  let offset = 346
  const optionalKey = (n: number) => {
    data[offset++] = 1
    data.set(key(n).toBytes(), offset)
    offset += 32
  }
  data[offset++] = 2
  offset += 16
  optionalKey(1)
  optionalKey(2)
  offset += 32 + 1 + 1
  optionalKey(3)
  offset += 16 + 1
  optionalKey(4)
  data.writeBigUInt64LE(200n, offset)
  data.writeBigUInt64LE(1n, offset + 8)
  const decoded = parseStakePoolFees(data)
  expect(decoded.preferredWithdrawValidator?.toBase58()).toBe(key(2).toBase58())
  expect(decoded.solDepositAuthority?.toBase58()).toBe(key(3).toBase58())
  expect(decoded.solWithdrawAuthority?.toBase58()).toBe(key(4).toBase58())
  expect(decoded.solWithdrawalFee).toEqual({ denominator: 200n, numerator: 1n })
})

test('a preferred active source and SPL priority can rule out a larger alternative', () => {
  const min = MIN_VALIDATOR_STAKE_LAMPORTS
  const select = (list: ReturnType<typeof validator>[], preferred: PublicKey | null) =>
    selectWithdrawStakeSource(key(3), list, preferred, 2n, 1_000_000n)
  const preferred = validator(1, min + 2_000_000_000n)
  const other = validator(2, min + 3_000_000_000n, min + 4_000_000_000n)
  expect(select([other, preferred], preferred.voteAccount).withdrawableStakeLamports).toBe(2_000_000_000n)
  expect(select([other, { ...preferred, activeStakeLamports: min + 4n }], preferred.voteAccount).bestSource).toBeNull()
  expect(select([other], key(8)).bestSource).toBeNull()
  expect(select([validator(1, min + 3n), validator(2, 0n, min + 3_000_000_000n)], null).bestSource).toBeNull()
  expect(select([validator(1, min + 2n), validator(2, 0n, min + 3_000_000_000n)], null).bestSource?.kind).toBe('validator_transient')
})

test('Sanctum liquidity curve accounts for fees retained in the pool', () => {
  const state = parseSanctumReserveAccounts({ poolData: null, reservesLamports: 1000n, feeData: null, protocolFeeData: null })
  const fullSlope = { ...state, maxLiqNum: 0n, maxLiqDen: 1n, zeroLiqNum: 1n, zeroLiqDen: 1n }
  expect(estimateSanctumUnstakeFee(fullSlope, 1000n).feeLamports).toBe(500n)
  expect(estimateSanctumUnstakeFee({ ...fullSlope, incomingStakeLamports: 500n }, 1000n).feeLamports).toBe(600n)
  expect(estimateSanctumUnstakeFee({ ...state, feeKind: 'flat', maxLiqNum: 1n, maxLiqDen: 100n }, 101n).feeLamports).toBe(2n)
})

