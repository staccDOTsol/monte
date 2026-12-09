import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemInstruction,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
} from '@solana/web3.js'
import {
  bufferAddress,
  BYTES,
  checkBuffer,
  checkCandidate,
  CHUNK,
  classify,
  createBufferInstructions,
  DATA,
  extendInstruction,
  FLOOR,
  funding,
  getMode,
  HASH,
  LOADER,
  MANAGER,
  missingChunks,
  OLD_BYTES,
  PAYER,
  positionEligibility,
  PROGRAM,
  upgradeInstruction,
  writeInstruction,
  reconcileBalances,
  pendingSettled,
} from '../src/blender_venue_upgrade'
const repo = path.resolve(import.meta.dir, '../../blender-vaults')
const old = fs.readFileSync(path.join(repo, 'tests/fixtures/legacy-mainnet/blender_venue.so'))
const elf = fs.readFileSync(path.join(repo, 'target/deploy/blender_venue.so'))
const metadata = (bytes: Buffer, executable = false) => ({
  owner: LOADER,
  data: bytes,
  executable,
  lamports: 1_556_293_560,
  rentEpoch: 0,
})
const tag = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
const program = metadata(Buffer.concat([tag(2), DATA.toBuffer()]), true)
function programData(payload: Buffer, authority: PublicKey = MANAGER) {
  const head = Buffer.alloc(45)
  head.writeUInt32LE(3)
  head.writeBigUInt64LE(476787611n, 4)
  head[12] = 1
  authority.toBuffer().copy(head, 13)
  return metadata(Buffer.concat([head, payload]))
}
describe('Venue release public preflight', () => {
  test('requires exact candidate and pinned baseline with or without extension', () => {
    expect(() => checkCandidate(elf)).not.toThrow()
    expect(() => checkCandidate(old)).toThrow()
    expect(classify(program, programData(old))).toBe('baseline')
    expect(classify(program, programData(Buffer.concat([old, Buffer.alloc(BYTES - OLD_BYTES)])))).toBe(
      'baseline',
    )
    expect(classify(program, programData(elf))).toBe('released')
    const changed = Buffer.from(old)
    changed[123] ^= 1
    expect(() => classify(program, programData(changed))).toThrow()
    expect(() => classify(program, programData(Buffer.concat([old, Buffer.from([1])])))).toThrow()
    const polluted = Buffer.alloc(BYTES)
    old.copy(polluted)
    polluted[OLD_BYTES + 100] = 1
    expect(() => classify(program, programData(polluted))).toThrow()
    expect(() => classify(program, programData(old, PAYER))).toThrow()
    expect(() => classify({ ...program, owner: SystemProgram.programId }, programData(old))).toThrow()
  })
  test('permits only the pinned rent-exempt buffer with the program manager as authority', () => {
    const head = Buffer.concat([tag(1), Buffer.from([1]), MANAGER.toBuffer()])
    const a = metadata(Buffer.concat([head, elf]))
    expect(checkBuffer(null, 0)).toBeNull()
    expect(checkBuffer(a, a.lamports)?.equals(elf)).toBe(true)
    expect(() => checkBuffer({ ...a, owner: SystemProgram.programId }, 0)).toThrow()
    expect(() => checkBuffer(a, a.lamports + 1)).toThrow()
    expect(() => checkBuffer({ ...a, data: a.data.subarray(1) }, a.lamports)).toThrow()
    const wrong = Buffer.from(a.data)
    PAYER.toBuffer().copy(wrong, 5)
    expect(() => checkBuffer({ ...a, data: wrong }, 0)).toThrow()
  })
  test('spends neither wallet floor and never nets an eventual buffer refund against funding', () => {
    const debit = 1_556_252_920 + 337_393_280,
      fees = 3_575_740
    expect(funding(262_042_066, 252_440_022, debit, fees)).toEqual({
      ready: false,
      payerShortfall: 1_885_179_874,
      managerShortfall: 0,
    })
    expect(funding(FLOOR + debit + fees, FLOOR, debit, fees).ready).toBe(true)
    expect(funding(FLOOR + debit + fees - 1, FLOOR, debit, fees).ready).toBe(false)
    expect(funding(FLOOR + debit + fees, FLOOR - 1, debit, fees).ready).toBe(false)
  })
  test('reconciles a fully returned buffer and rejects a missing refund or floor breach', () => {
    const pre = [FLOOR + 600_000, FLOOR + 10, 1_556_252_920, 1_556_293_560]
    const post = [pre[0] + pre[2] - 10_030, pre[1], 0, pre[3]]
    expect(reconcileBalances(pre, post, 10_030, 0, 1, 2, 3)).toBe(pre[2])
    expect(() => reconcileBalances(pre, [post[0] - 1, ...post.slice(1)], 10_030, 0, 1, 2, 3)).toThrow()
    expect(() => reconcileBalances(pre, [post[0], FLOOR - 1, 0, post[3]], 10_030, 0, 1, 2, 3)).toThrow()
    expect(() => reconcileBalances(pre, [post[0], pre[1], 1, post[3]], 10_030, 0, 1, 2, 3)).toThrow()
  })
  test('recovery waits for finality or an absent signature past finalized expiry', () => {
    expect(pendingSettled({ confirmationStatus: 'confirmed' }, 1_000, 500)).toBe(false)
    expect(pendingSettled({ confirmationStatus: 'finalized' }, 400, 500)).toBe(true)
    expect(pendingSettled(null, 500, 500)).toBe(false)
    expect(pendingSettled(null, 501, 500)).toBe(true)
  })
  test('defaults to read-only and respects the shared position journal gate', () => {
    expect(getMode([])).toBe('preflight')
    expect(() => getMode(['unknown'])).toThrow()
    expect(() => getMode(['preflight', 'execute'])).toThrow()
    expect(positionEligibility(false)).toBe(true)
    expect(positionEligibility(true)).toBe(false)
    const gate = {
      program: PROGRAM.toBase58(),
      candidateSha256: HASH,
      phase: 'funded',
      withdrawalsOutstanding: 2,
    }
    expect(positionEligibility(true, gate)).toBe(true)
    expect(positionEligibility(true, { ...gate, candidateSha256: 'different' })).toBe(false)
    expect(positionEligibility(true, { ...gate, phase: 'pending' })).toBe(false)
    expect(positionEligibility(true, { ...gate, phase: 'restored' })).toBe(false)
    expect(positionEligibility(true, { ...gate, phase: 'restored', withdrawalsOutstanding: 0 })).toBe(true)
  })
})
describe('native loader instructions (unsigned)', () => {
  test('seeded payer-owned creation and pinned upgrade accounts match native loader v3', async () => {
    const buffer = await bufferAddress()
    expect(buffer.toBase58()).toBe('C51NaTbacHhbeMuAquiyARCeTM4VWFHTnfomGc6iDvra')
    const [create, init] = createBufferInstructions(buffer, 1_556_252_920)
    const decoded = SystemInstruction.decodeCreateWithSeed(create)
    expect(
      decoded.fromPubkey.equals(PAYER) &&
        decoded.basePubkey.equals(PAYER) &&
        decoded.newAccountPubkey.equals(buffer),
    ).toBe(true)
    expect(decoded.programId.equals(LOADER)).toBe(true)
    expect(decoded.space).toBe(BYTES + 37)
    expect(decoded.lamports).toBe(1_556_252_920)
    expect(init.keys.map((x) => x.pubkey.toBase58())).toEqual([buffer, MANAGER].map(String))
    expect(init.data.readUInt32LE()).toBe(0)
    const extend = extendInstruction(BYTES - OLD_BYTES)
    expect(extend.data.readUInt32LE()).toBe(6)
    expect(extend.data.readUInt32LE(4)).toBe(66416)
    expect(extend.keys.map((x) => x.pubkey.toBase58())).toEqual(
      [DATA, PROGRAM, SystemProgram.programId, PAYER].map(String),
    )
    const upgrade = upgradeInstruction(buffer)
    expect(upgrade.programId.equals(LOADER)).toBe(true)
    expect(upgrade.data.equals(tag(3))).toBe(true)
    expect(upgrade.keys.map((x) => x.pubkey.toBase58())).toEqual(
      [DATA, PROGRAM, buffer, PAYER, SYSVAR_RENT_PUBKEY, SYSVAR_CLOCK_PUBKEY, MANAGER].map(String),
    )
    expect(upgrade.keys.map((x) => x.isSigner)).toEqual([false, false, false, false, false, false, true])
    expect(upgrade.keys.map((x) => x.isWritable)).toEqual([true, true, true, true, false, false, false])
  })
  test('every native write fits a serialized Solana transaction and only mismatched chunks resume', async () => {
    const buffer = await bufferAddress()
    const missing = missingChunks(elf, null)
    expect(missing.length).toBe(355)
    const reconstructed = Buffer.alloc(elf.length)
    const makeTx = (ix: ReturnType<typeof writeInstruction>) =>
      new Transaction({ feePayer: PAYER, recentBlockhash: SystemProgram.programId.toBase58() }).add(
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5_000 }),
        ix,
      )
    let maxSize = 0
    for (const offset of missing) {
      const ix = writeInstruction(buffer, offset, elf.subarray(offset, offset + CHUNK))
      expect(ix.data.readUInt32LE()).toBe(1)
      expect(ix.data.readUInt32LE(4)).toBe(offset)
      expect(Number(ix.data.readBigUInt64LE(8))).toBe(ix.data.length - 16)
      ix.data.copy(reconstructed, offset, 16)
      const tx = makeTx(ix)
      expect(tx.compileMessage().header.numRequiredSignatures).toBe(2)
      maxSize = Math.max(
        maxSize,
        tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length,
      )
    }
    expect(maxSize).toBeLessThanOrEqual(1232)
    expect(reconstructed.equals(elf)).toBe(true)
    expect(missingChunks(elf, reconstructed)).toEqual([])
    reconstructed[CHUNK + 100] ^= 1
    expect(missingChunks(elf, reconstructed)).toEqual([CHUNK])
  })
})

