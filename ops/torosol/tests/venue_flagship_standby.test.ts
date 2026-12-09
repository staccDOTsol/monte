import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import {
  enforceHold,
  flagship,
  flagshipStandbyInFlight,
  registerFlagshipSend,
  runAdmittedFlagshipPair,
  samePosition,
  writesFlagship,
  type FrozenFlagship,
} from '../src/lib/venue_release/flagship_standby'
import { minManagerLamports, withdrawalAndRestoreDelta } from '../src/venue_flagship_standby'
const req = { ...flagship, requestId: 'eddbaadd-0000-4811-aaab-000000000001' }
const cp: FrozenFlagship = {
  ...req,
  slot: 5,
  liquidity: '1010',
  tickLowerIndex: -11400,
  tickUpperIndex: -11280,
}
test('NFT standby blocks only writable protected accounts, including writable NFT mint or ATA', () => {
  for (const k of [flagship.position, flagship.nftAccount, flagship.nftMint, flagship.pool]) {
    const ix = (isWritable: boolean) =>
      new TransactionInstruction({
        programId: SystemProgram.programId,
        keys: [{ pubkey: new PublicKey(k), isSigner: false, isWritable }],
        data: Buffer.alloc(0),
      })
    expect(writesFlagship([ix(true)])).toBe(k !== flagship.pool)
    expect(writesFlagship([ix(false)])).toBe(false)
  }
})
test('a held position survives restart, stale completion, missing request, and malformed release evidence', () => {
  expect(enforceHold(null, null, null)).toBeNull()
  expect(enforceHold(req, null, cp)).toEqual({ requestId: req.requestId })
  expect(enforceHold(req, { ...req, requestId: 'old' }, cp)).toEqual({ requestId: req.requestId })
  expect(() => enforceHold(null, null, cp)).toThrow()
  expect(() => enforceHold({ ...req, authority: flagship.pool }, null, cp)).toThrow()
  expect(() => enforceHold(req, { ...req, outcome: 'partial', slot: 10 }, cp)).toThrow()
  expect(enforceHold(req, { ...req, outcome: 'restored', slot: 10 }, cp)).toBeNull()
  expect(enforceHold(req, { ...req, outcome: 'unpulled', slot: 10 }, null)).toBeNull()
})
test('manager threshold does not round or permit negative or ambiguous amounts', () => {
  expect(minManagerLamports([])).toBe(0)
  expect(minManagerLamports(['--min-manager-sol', '0.48'])).toBe(480000000)
  expect(minManagerLamports(['--min-manager-sol', '0.480000001'])).toBe(480000001)
  for (const v of ['-1', '.5', 'NaN', '0.1234567891', '1e2'])
    expect(() => minManagerLamports(['--min-manager-sol', v])).toThrow()
})
const whir = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc'
function event(kind: string, emitter: string, position = flagship.position) {
  const data = Buffer.alloc(128)
  createHash('sha256')
    .update('event:' + kind)
    .digest()
    .copy(data, 0, 0, 8)
  new PublicKey(flagship.pool).toBuffer().copy(data, 8)
  new PublicKey(position).toBuffer().copy(data, 40)
  data.writeInt32LE(cp.tickLowerIndex, 72)
  data.writeInt32LE(cp.tickUpperIndex, 76)
  data.writeBigUInt64LE(959n, 80)
  return [
    'Program ' + emitter + ' invoke [1]',
    'Program data: ' + data.toString('base64'),
    'Program ' + emitter + ' success',
  ]
}
test('requires a unique authentic Orca event for exact market, position, direction and frozen range', () => {
  const d = event('LiquidityDecreased', whir),
    u = event('LiquidityIncreased', whir)
  expect(withdrawalAndRestoreDelta(d, 'LiquidityDecreased', cp)).toBe(959n)
  expect(withdrawalAndRestoreDelta(u, 'LiquidityIncreased', cp)).toBe(959n)
  expect(() => withdrawalAndRestoreDelta(u, 'LiquidityDecreased', cp)).toThrow()
  expect(() =>
    withdrawalAndRestoreDelta(
      event('LiquidityDecreased', SystemProgram.programId.toBase58()),
      'LiquidityDecreased',
      cp,
    ),
  ).toThrow()
  expect(() =>
    withdrawalAndRestoreDelta(event('LiquidityDecreased', whir, flagship.pool), 'LiquidityDecreased', cp),
  ).toThrow()
  expect(() => withdrawalAndRestoreDelta([...d, ...d], 'LiquidityDecreased', cp)).toThrow()
  expect(() => withdrawalAndRestoreDelta(d, 'LiquidityDecreased', { ...cp, tickUpperIndex: 0 })).toThrow()
  expect(samePosition(cp, { ...cp, liquidity: '959' })).toBe(false)
})

test('admitted 2-tx pair holds inFlight across both legs and updates expiry fence cleanly', async () => {
  const ix = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys: [{ pubkey: new PublicKey(flagship.position), isSigner: false, isWritable: true }],
    data: Buffer.alloc(0),
  })
  expect(flagshipStandbyInFlight().inFlight).toBe(0)
  await runAdmittedFlagshipPair(async () => {
    expect(flagshipStandbyInFlight().inFlight).toBe(1)
    expect(flagshipStandbyInFlight().admittedPairDepth).toBe(1)
    const done1 = registerFlagshipSend([ix], 500_000_001)
    expect(flagshipStandbyInFlight().inFlight).toBe(2)
    done1?.()
    // Between tx1 and tx2, inFlight MUST remain >= 1 so standby cannot ack mid-pair!
    expect(flagshipStandbyInFlight().inFlight).toBe(1)
    const done2 = registerFlagshipSend([ix], 500_000_099, { allowAdmittedPair: true })
    expect(flagshipStandbyInFlight().inFlight).toBe(2)
    expect(flagshipStandbyInFlight().latestSentExpiry).toBe(500_000_099)
    done2?.()
  })
  expect(flagshipStandbyInFlight().inFlight).toBe(0)
  expect(flagshipStandbyInFlight().admittedPairDepth).toBe(0)
})

