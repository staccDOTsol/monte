import { expect, test } from 'bun:test'
import { Keypair, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import { buildV1Transaction, inspectV1TransactionWire, verifyV1Signature } from '../src/lib_v1_atomic_claim'
import { hash, newJournal, type Attempt, type Kind, readPlan } from '../src/lib/venue_release/journal'
import { assertCurrentBlock, inspectPrepared, pendingPosition, signPrepared } from '../src/venue_release_sign'

// Both keys and all messages are generated fixtures. No operator key loader or network transport is invoked.
const payer = Keypair.generate(),
  manager = Keypair.generate(),
  subject = Keypair.generate().publicKey
const roles = { payer: payer.publicKey.toBase58(), manager: manager.publicKey.toBase58() }
const plan = readPlan()
const block = Keypair.generate().publicKey.toBase58()
function fixture(kind: Kind = 'pull', other = manager) {
  const keys = [{ pubkey: subject, isSigner: false, isWritable: true }]
  if (kind !== 'close') keys.push({ pubkey: other.publicKey, isSigner: true, isWritable: false })
  const ix = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys,
    data: Buffer.from([1, 2, 3]),
  })
  const tx = buildV1Transaction({ feePayer: payer.publicKey, recentBlockhash: block, instructions: [ix] })
  const id = hash(tx.messageBytes)
  const a: Attempt = {
    kind,
    subjects: [subject.toBase58()],
    id,
    wireHash: id,
    expires: 100,
    preparedSlot: 50,
    state: 'pending',
    minPayerDelta: 0,
    minToroDelta: '0',
  }
  return { a, raw: Buffer.from(tx.serializedTx) }
}
test('preserves the journaled message and signs both native-v1 trailer slots in static address order', () => {
  const { raw, a } = fixture(),
    signed = signPrepared(raw, a, roles, [payer, manager])
  const d = inspectV1TransactionWire(signed),
    msg = signed.subarray(0, d.messageBytesLen)
  expect(hash(msg)).toBe(a.id)
  expect(d.recentBlockhash).toBe(block)
  expect(msg.equals(raw.subarray(0, d.messageBytesLen))).toBe(true)
  expect(raw.subarray(d.messageBytesLen).every((x) => x === 0)).toBe(true)
  expect(
    verifyV1Signature(msg, signed.subarray(d.messageBytesLen, d.messageBytesLen + 64), payer.publicKey),
  ).toBe(true)
  expect(verifyV1Signature(msg, signed.subarray(d.messageBytesLen + 64), manager.publicKey)).toBe(true)
  expect(() => inspectPrepared(signed, a, roles)).toThrow()
})
test('a closure requires only the fee payer and does not accept another signer', () => {
  const { a, raw } = fixture('close'),
    signed = signPrepared(raw, a, roles, [payer])
  expect(inspectV1TransactionWire(signed).numRequiredSignatures).toBe(1)
  expect(() => signPrepared(raw, a, roles, [payer, manager])).toThrow()
  expect(() => signPrepared(raw, { ...a, kind: 'pull' }, roles, [payer])).toThrow()
})
test('rejects altered messages, unknown or swapped signers, contradictory operation subjects, and malformed wire', () => {
  const { a, raw } = fixture()
  const altered = Buffer.from(raw)
  altered[9] ^= 1
  expect(() => signPrepared(altered, a, roles, [payer, manager])).toThrow()
  expect(() => signPrepared(raw, a, roles, [manager, payer])).toThrow()
  const third = Keypair.generate(),
    f = fixture('claim', third)
  expect(() => signPrepared(f.raw, f.a, roles, [payer, third])).toThrow()
  expect(() => inspectPrepared(raw, { ...a, subjects: [third.publicKey.toBase58()] }, roles)).toThrow()
  expect(() => inspectPrepared(raw.subarray(1), a, roles)).toThrow()
  expect(() => inspectPrepared(Buffer.alloc(4097), a, roles)).toThrow()
})
test('pins the active release journal, phase, pending attempt, subjects and previously-submitted guard', () => {
  const a = { ...fixture().a, subjects: [plan.positions[0]!.position] },
    j = newJournal(0n)
  j.attempts.push(a)
  expect(pendingPosition(j, plan)).toBe(a)
  expect(() => pendingPosition(null, plan)).toThrow()
  expect(() => pendingPosition({ ...j, planHash: 'different' }, plan)).toThrow()
  expect(() => pendingPosition({ ...j, attempts: [a, a] }, plan)).toThrow()
  expect(() => pendingPosition({ ...j, attempts: [{ ...a, signature: 'already-sent' }] }, plan)).toThrow()
  expect(() => pendingPosition({ ...j, attempts: [{ ...a, id: 'different' }] }, plan)).toThrow()
  expect(() =>
    pendingPosition({ ...j, attempts: [{ ...a, subjects: [subject.toBase58()] }] }, plan),
  ).toThrow()
  expect(() => pendingPosition({ ...j, mode: 'restored' }, plan)).toThrow()
  expect(() =>
    pendingPosition({ ...j, mode: 'restoring', attempts: [{ ...a, kind: 'restore' }] }, plan),
  ).toThrow()
  expect(() => pendingPosition({ ...j, attempts: [{ ...a, expires: -1 }] }, plan)).toThrow()
})
test('requires a live prepared blockhash and height strictly before its expiry', () => {
  expect(() => assertCurrentBlock(true, 99, 100)).not.toThrow()
  expect(() => assertCurrentBlock(true, 100, 100)).toThrow()
  expect(() => assertCurrentBlock(false, 99, 100)).toThrow()
})

