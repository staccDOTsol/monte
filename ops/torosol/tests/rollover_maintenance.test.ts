import { expect, test } from 'bun:test'
import { Keypair, PublicKey } from '@solana/web3.js'
import { rolloverPhase, buildRolloverMaintenance, assertRolloverBudget } from '../src/lib/epoch_rollover'
import type { ParsedStakePool, ParsedValidatorInfo } from '../src/sanctum'
import { inspectV1TransactionWire, verifyV1Signature } from '../src/lib_v1_atomic_claim'

const pk = (v: number) => new PublicKey(Buffer.alloc(32, v))
const fee = { numerator: 0n, denominator: 1n }
const state: ParsedStakePool = {
  manager: pk(1),
  staker: pk(2),
  validatorList: pk(3),
  reserveStake: pk(4),
  poolMint: pk(5),
  managerFeeAccount: pk(6),
  totalLamports: 100n,
  poolTokenSupply: 40n,
  lastUpdateEpoch: 10n,
  epochFee: fee,
  solDepositFee: fee,
  solWithdrawalFee: fee,
  navSolPerToken: 2.5,
}
const validator = (v: number): ParsedValidatorInfo => ({
  activeStakeLamports: 10n,
  transientStakeLamports: 0n,
  lastUpdateEpoch: 10n,
  transientSeedSuffix: 0n,
  validatorSeedSuffix: 0,
  status: 0,
  voteAccount: pk(v + 15),
})
const fixture = {
  stakePool: pk(7),
  state,
  validators: [validator(0)],
  epoch: 11,
  escrow: { address: pk(13), bytes: 178, rent: 2500000 },
  payer: pk(8),
  feeAta: pk(9),
  withheld: 17n,
  burnPct: 60,
  decimals: 9,
  blockhash: pk(10).toBase58(),
}

test('only the first six slots allow rollover, last fifteen are preparation', () => {
  for (const i of [0, 1, 5]) expect(rolloverPhase({ slotIndex: i, slotsInEpoch: 432000 })).toBe('rollover')
  for (const i of [6, 20009, 431984])
    expect(rolloverPhase({ slotIndex: i, slotsInEpoch: 432000 })).toBe('idle')
  for (const i of [431985, 431999])
    expect(rolloverPhase({ slotIndex: i, slotsInEpoch: 432000 })).toBe('prepare')
  for (const i of [-1, 432000, NaN])
    expect(() => rolloverPhase({ slotIndex: i, slotsInEpoch: 432000 })).toThrow()
})
test('genuine 0x81 wire orders validator updates, pool sync, mint fee withdrawal, checked burn, and supply resync', () => {
  const result = buildRolloverMaintenance(fixture)!
  expect([...result.instructions.map((ix) => ix.data[0])]).toEqual([6, 7, 0, 18, 26, 15, 12, 9, 7])
  expect(result.instructions[4].data[1]).toBe(2)
  expect(result.instructions[5].data.readBigUInt64LE(1)).toBe(10n)
  expect(result.instructions[5].data[9]).toBe(9)
  expect(result.instructions[5].keys[0].pubkey.equals(fixture.escrow.address)).toBe(true)
  expect(result.instructions[6].data.readBigUInt64LE(1)).toBe(7n)
  expect(result.instructions[7].keys[1].pubkey.equals(fixture.payer)).toBe(true)
  expect(result.burned).toBe(10n)
  const wire = inspectV1TransactionWire(result.transaction.serializedTx)
  expect(result.transaction.serializedTx[0]).toBe(0x81)
  expect(wire.staticAddresses.length).toBe(result.transaction.staticAddresses.length)
  expect(result.transaction.signatures.every((sig) => sig.every((b) => b === 0))).toBe(true)
})
test('stale batches cover every supplied validator with the matching start index', () => {
  const validators = Array.from({ length: 25 }, (_, i) => validator(i))
  const result = buildRolloverMaintenance({ ...fixture, validators, withheld: 0n })!
  expect(result.instructions.slice(0, -1).map((ix) => ix.data.readUInt32LE(1))).toEqual([0, 5, 10, 15, 20])
  expect(result.transaction.staticAddresses.length).toBeLessThanOrEqual(64)
  expect(() => buildRolloverMaintenance({ ...fixture, validators: [...validators, validator(25)] })).toThrow(
    '25',
  )
})
test('reject oversized compositions and invalid fees, avoid no-op updates', () => {
  assertRolloverBudget(64, 4096)
  expect(() => assertRolloverBudget(65, 4096)).toThrow()
  expect(() => assertRolloverBudget(64, 4097)).toThrow()
  expect(() => buildRolloverMaintenance({ ...fixture, burnPct: 101 })).toThrow()
  expect(() => buildRolloverMaintenance({ ...fixture, epoch: 9 })).toThrow()
  expect(buildRolloverMaintenance({ ...fixture, epoch: 10, withheld: 0n })).toBeNull()
  expect(buildRolloverMaintenance({ ...fixture, epoch: 10, withheld: 1n })).toBeNull()
})

test('both fee payer and temporary token account must sign the exact released message', () => {
  const manager = Keypair.generate()
  const escrow = Keypair.generate()
  const plan = buildRolloverMaintenance({
    ...fixture,
    payer: manager.publicKey,
    escrow: { ...fixture.escrow, address: escrow.publicKey },
    signers: [escrow, manager],
  })!
  expect(plan.transaction.signerPubkeys).toEqual([manager.publicKey.toBase58(), escrow.publicKey.toBase58()])
  for (const [i, key] of [manager, escrow].entries()) {
    expect(
      verifyV1Signature(plan.transaction.messageBytes, plan.transaction.signatures[i]!, key.publicKey),
    ).toBe(true)
  }
})

