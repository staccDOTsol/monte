import { expect, test } from 'bun:test'
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import { buildV1Transaction, inspectV1TransactionWire, verifyV1Signature } from '../src/lib_v1_atomic_claim'
import { flagship, type FrozenFlagship } from '../src/lib/venue_release/flagship_standby'
import { hash } from '../src/lib/venue_release/journal'
import {
  inspectPreparedFlagship,
  pendingFlagshipAttempt,
  signPreparedFlagship,
  type FlagshipAttempt,
  type FlagshipJournal,
} from '../src/venue_flagship_sign'

const payer = Keypair.generate()
const manager = Keypair.generate()
const roles = { payer: payer.publicKey.toBase58(), manager: manager.publicKey.toBase58() }
const block = Keypair.generate().publicKey.toBase58()

const frozen: FrozenFlagship = {
  ...flagship,
  requestId: '11111111-2222-4333-8444-555555555555',
  slot: 477097000,
  tickLowerIndex: -11456,
  tickUpperIndex: -11384,
  liquidity: '114374338490',
}

function makeFixture(kind: 'pull' | 'restore' = 'pull', extraSigner: Keypair = manager) {
  const ix = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys: [
      { pubkey: new PublicKey(flagship.position), isSigner: false, isWritable: true },
      { pubkey: extraSigner.publicKey, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([7, 8, 9]),
  })
  const tx = buildV1Transaction({ feePayer: payer.publicKey, recentBlockhash: block, instructions: [ix] })
  const wireHash = hash(tx.messageBytes)
  const attempt: FlagshipAttempt = {
    kind,
    state: 'prepared',
    wireHash,
    preparedSlot: 477097050,
    expires: 477097200,
    minimumPayerDelta: kind === 'pull' ? 600_000_000 : -700_000_000,
  }
  const journal: FlagshipJournal = {
    ...frozen,
    version: 1,
    phase: 'prepared',
    delta: '108655621565',
    maximumRestoreLamports: 700_000_000,
    maximumNavLamportsPerToro: '2975036239',
    feeEpoch: 1104,
    reviewBySlot: 477097950,
    attempts: [attempt],
    ...(kind === 'restore' ? { pullSignature: '5'.repeat(88) } : {}),
  }
  return { raw: Buffer.from(tx.serializedTx), attempt, journal }
}

test('signs flagship native-v1 pull and restore wires in exact [payer, manager] order', () => {
  for (const kind of ['pull', 'restore'] as const) {
    const { raw, attempt, journal } = makeFixture(kind)
    expect(pendingFlagshipAttempt(journal, frozen)).toBe(attempt)
    const signed = signPreparedFlagship(raw, attempt, roles, [payer, manager])
    const decoded = inspectV1TransactionWire(signed)
    const msg = signed.subarray(0, decoded.messageBytesLen)
    expect(hash(msg)).toBe(attempt.wireHash)
    expect(verifyV1Signature(msg, signed.subarray(decoded.messageBytesLen, decoded.messageBytesLen + 64), payer.publicKey)).toBe(true)
    expect(verifyV1Signature(msg, signed.subarray(decoded.messageBytesLen + 64), manager.publicKey)).toBe(true)
    expect(() => inspectPreparedFlagship(signed, attempt, roles)).toThrow()
  }
})

test('rejects mismatched frozen checkpoint, duplicate/signed attempts, swapped signers, and wrong phase', () => {
  const { raw, attempt, journal } = makeFixture('pull')
  expect(() => pendingFlagshipAttempt(null, frozen)).toThrow()
  expect(() => pendingFlagshipAttempt({ ...journal, liquidity: '1' }, frozen)).toThrow()
  expect(() => pendingFlagshipAttempt({ ...journal, pullSignature: '5'.repeat(88) }, frozen)).toThrow()
  expect(() => pendingFlagshipAttempt({ ...journal, attempts: [attempt, attempt] }, frozen)).toThrow()
  expect(() =>
    pendingFlagshipAttempt({ ...journal, attempts: [{ ...attempt, signature: 'already-sent' }] }, frozen),
  ).toThrow()
  expect(() => signPreparedFlagship(raw, attempt, roles, [manager, payer])).toThrow()
  const altered = Buffer.from(raw)
  altered[10] ^= 1
  expect(() => signPreparedFlagship(altered, attempt, roles, [payer, manager])).toThrow()
})

