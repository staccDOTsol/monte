// bun run src/blender_venue_upgrade.ts [preflight|verify|execute|resume]
// Only execute/resume sign. Interrupted sends are reconciled before any new signature.
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type AccountInfo,
  type Keypair,
} from '@solana/web3.js'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { loadManagerKeypair, loadOrcaAuthKeypair, RPC_URL } from './config'
import { confirmByPolling, sleep } from './tx'
import { flagshipObligation, readJournal, sideReturnBudget } from './lib/venue_release/journal'

const key = (v: string) => new PublicKey(v)
export const PROGRAM = key('9ENg28pf5XrzQb9syLZyb9VWmUT4widnNyR3aaCN43k7')
export const DATA = key('FojdqmywCxCFtv57pFUmE45R5modN1YgaP2LJ2UH8mTp')
export const MANAGER = key('331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth')
export const PAYER = key('12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2')
export const LOADER = key('BPFLoaderUpgradeab1e11111111111111111111111')
export const OLD_HASH = 'fd7b9ede1d8f7ad035c925457d6d43510c0179d9f9842f735965ea0ccc0ee4b4'
export const HASH = '563de85ad7eb19ac3b2ed9971af32bac642ff04cac389cbb5428b0e79474f52f'
export const OLD_BYTES = 239_768,
  BYTES = 306_184,
  FLOOR = 250_000_000,
  CHUNK = 864
const GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const seed = 'venue-' + HASH.slice(0, 24)
const root = path.resolve(import.meta.dir, '..')
const dir = path.join(root, 'state/blender_venue_release_20261203')
const elfFile = path.resolve(root, '../blender-vaults/target/deploy/blender_venue.so')
const autoResize = key('EhisBfVtGvEA8bVCVN5VMaYEaX6iTfoUrmcDi8LY7Kxy')
const removeExtend = key('5Ach9H8V5NCNDQg7Md6HnJmVttF3tzHwiWWucnnFd4jz')
const digest = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex')
const withPrice = () => ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5_000 })
const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true })
const r = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false })
const numberData = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
type Acct = AccountInfo<Buffer> | null
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message)
}
export function checkCandidate(elf: Buffer) {
  check(elf.length === BYTES && digest(elf) === HASH, 'Candidate ELF differs from the tested build')
}
export function classify(program: Acct, data: Acct) {
  check(
    PublicKey.findProgramAddressSync([PROGRAM.toBuffer()], LOADER)[0].equals(DATA),
    'Invalid pinned ProgramData',
  )
  check(
    program?.executable &&
      program.owner.equals(LOADER) &&
      program.data.length === 36 &&
      program.data.readUInt32LE(0) === 2 &&
      program.data.subarray(4).equals(DATA.toBuffer()),
    'Unexpected Venue program account',
  )
  check(
    data &&
      !data.executable &&
      data.owner.equals(LOADER) &&
      data.data.length >= 45 &&
      data.data.readUInt32LE(0) === 3 &&
      data.data[12] === 1 &&
      data.data.subarray(13, 45).equals(MANAGER.toBuffer()),
    'Unexpected ProgramData authority',
  )
  const image = data.data.subarray(45)
  if (image.length === BYTES && digest(image) === HASH) return 'released'
  check(
    (image.length === OLD_BYTES || image.length === BYTES) &&
      digest(image.subarray(0, OLD_BYTES)) === OLD_HASH &&
      !image.subarray(OLD_BYTES).some((x) => x !== 0),
    'Unrecognized current Venue program or capacity',
  )
  return 'baseline'
}
function checkWallet(a: Acct) {
  check(
    a && a.owner.equals(SystemProgram.programId) && !a.executable && a.data.length === 0,
    'Unexpected system wallet',
  )
  return a.lamports
}
export function checkBuffer(a: Acct, rent: number) {
  if (!a) return null
  check(
    a.owner.equals(LOADER) &&
      !a.executable &&
      a.data.length === 37 + BYTES &&
      a.data.readUInt32LE(0) === 1 &&
      a.data[4] === 1 &&
      a.data.subarray(5, 37).equals(MANAGER.toBuffer()) &&
      a.lamports >= rent,
    'Unexpected buffer ownership, authority, capacity or rent',
  )
  return a.data.subarray(37)
}
function featureActive(a: Acct) {
  if (!a) return false
  check(
    a.owner.toBase58() === 'Feature111111111111111111111111111111111111' && a.data.length >= 9,
    'Unexpected feature state',
  )
  return a.data[0] === 1
}
export const bufferAddress = () => PublicKey.createWithSeed(PAYER, seed, LOADER)
export function createBufferInstructions(buffer: PublicKey, rent: number) {
  return [
    SystemProgram.createAccountWithSeed({
      fromPubkey: PAYER,
      newAccountPubkey: buffer,
      basePubkey: PAYER,
      seed,
      lamports: rent,
      space: BYTES + 37,
      programId: LOADER,
    }),
    new TransactionInstruction({ programId: LOADER, keys: [w(buffer), r(MANAGER)], data: numberData(0) }),
  ]
}
export const extendInstruction = (bytes: number) =>
  new TransactionInstruction({
    programId: LOADER,
    keys: [w(DATA), w(PROGRAM), r(SystemProgram.programId), w(PAYER, true)],
    data: Buffer.concat([numberData(6), numberData(bytes)]),
  })
export function writeInstruction(buffer: PublicKey, offset: number, bytes: Buffer) {
  check(
    Number.isSafeInteger(offset) && offset >= 0 && bytes.length > 0 && offset + bytes.length <= BYTES,
    'Invalid write range',
  )
  const length = Buffer.alloc(8)
  length.writeBigUInt64LE(BigInt(bytes.length))
  return new TransactionInstruction({
    programId: LOADER,
    keys: [w(buffer), r(MANAGER, true)],
    data: Buffer.concat([numberData(1), numberData(offset), length, bytes]),
  })
}
export const upgradeInstruction = (buffer: PublicKey) =>
  new TransactionInstruction({
    programId: LOADER,
    keys: [
      w(DATA),
      w(PROGRAM),
      w(buffer),
      w(PAYER),
      r(SYSVAR_RENT_PUBKEY),
      r(SYSVAR_CLOCK_PUBKEY),
      r(MANAGER, true),
    ],
    data: numberData(3),
  })
export function missingChunks(elf: Buffer, written: Buffer | null) {
  const writes: number[] = []
  for (let offset = 0; offset < elf.length; offset += CHUNK) {
    const target = elf.subarray(offset, offset + CHUNK)
    if (
      written ? !target.equals(written.subarray(offset, offset + CHUNK)) : target.some((byte) => byte !== 0)
    )
      writes.push(offset)
  }
  return writes
}
export function funding(payer: number, manager: number, setupDebit: number, fees: number) {
  const payerShortfall = Math.max(0, FLOOR + setupDebit + fees - payer)
  const managerShortfall = Math.max(0, FLOOR - manager)
  return { payerShortfall, managerShortfall, ready: payerShortfall === 0 && managerShortfall === 0 }
}
function transaction(blockhash: string, ixs: TransactionInstruction[]) {
  return new Transaction({ feePayer: PAYER, recentBlockhash: blockhash }).add(withPrice(), ...ixs)
}
async function fee(c: Connection, tx: Transaction) {
  const f = (await c.getFeeForMessage(tx.compileMessage(), 'confirmed')).value
  check(f !== null && Number.isSafeInteger(f) && f > 0, 'RPC could not price the transaction')
  return f
}
// A position journal and its published gate are written under the same writer lock.
export function positionEligibility(
  journal: boolean,
  gate?: { program: string; candidateSha256: string; phase: string; withdrawalsOutstanding: number },
) {
  if (!gate) return !journal
  return (
    gate.program === PROGRAM.toBase58() &&
    gate.candidateSha256 === HASH &&
    Number.isSafeInteger(gate.withdrawalsOutstanding) &&
    gate.withdrawalsOutstanding >= 0 &&
    (gate.phase === 'funded' || (gate.phase === 'restored' && gate.withdrawalsOutstanding === 0))
  )
}
function readJson(file: string) {
  const p = path.join(dir, file)
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : undefined
}
function save(file: string, value: unknown) {
  const filePath = path.join(dir, file),
    tmp = filePath + '.' + process.pid + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flush: true })
  fs.renameSync(tmp, filePath)
}
function positionReady() {
  return positionEligibility(
    fs.existsSync(path.join(dir, 'position-journal.json')),
    readJson('position-gate.json'),
  )
}
async function inspect(c: Connection, elf: Buffer, buffer: PublicKey, commitment: 'confirmed' | 'finalized') {
  const [accounts, bufRent, dataRent, last] = await Promise.all([
    c.getMultipleAccountsInfoAndContext(
      [PROGRAM, DATA, PAYER, MANAGER, buffer, autoResize, removeExtend],
      commitment,
    ),
    c.getMinimumBalanceForRentExemption(BYTES + 37, commitment),
    c.getMinimumBalanceForRentExemption(BYTES + 45, commitment),
    c.getLatestBlockhash('confirmed'),
  ])
  const [program, data, payerAccount, managerAccount, bufferAccount, auto, remove] = accounts.value
  const status = classify(program, data),
    payer = checkWallet(payerAccount),
    manager = checkWallet(managerAccount)
  const capacity = data!.data.length - 45,
    slot = Number(data!.data.readBigUInt64LE(4))
  const written = checkBuffer(bufferAccount, bufRent)
  const autoActive = featureActive(auto),
    removeActive = featureActive(remove)
  const needsExtend = capacity < BYTES && !autoActive
  check(!needsExtend || !removeActive, 'Current loader has no compatible explicit extension')
  const setup: TransactionInstruction[] = []
  if (status === 'baseline' && !bufferAccount) setup.push(...createBufferInstructions(buffer, bufRent))
  if (status === 'baseline' && needsExtend) setup.push(extendInstruction(BYTES - capacity))
  const extensionRent = Math.max(0, dataRent - data!.lamports)
  const setupDebit =
    status === 'released' ? 0 : (bufferAccount ? 0 : bufRent) + (needsExtend ? extensionRent : 0)
  const missing = status === 'released' ? [] : missingChunks(elf, written)
  const [setupFee, writeFee, upgradeFee] =
    status === 'released'
      ? [0, 0, 0]
      : await Promise.all([
          setup.length ? fee(c, transaction(last.blockhash, setup)) : Promise.resolve(0),
          fee(c, transaction(last.blockhash, [writeInstruction(buffer, 0, elf.subarray(0, CHUNK))])),
          fee(c, transaction(last.blockhash, [upgradeInstruction(buffer)])),
        ])
  const estimatedFees = setupFee + writeFee * missing.length + upgradeFee
  const obligations = flagshipObligation() + sideReturnBudget(readJournal())
  const refund = status === 'released' ? 0 : (bufferAccount?.lamports ?? bufRent)
  const restoreShortfall = Math.max(0, FLOOR + obligations - (payer - setupDebit - estimatedFees + refund))
  const eligible = positionReady() && restoreShortfall === 0
  const report = {
    mainnetGenesis: GENESIS,
    program: PROGRAM.toBase58(),
    programData: DATA.toBase58(),
    authority: MANAGER.toBase58(),
    payer: PAYER.toBase58(),
    spill: PAYER.toBase58(),
    buffer: buffer.toBase58(),
    sha256: HASH,
    programStatus: status,
    readSlot: accounts.context.slot,
    deploymentSlot: slot,
    currentCapacity: capacity,
    candidateBytes: BYTES,
    payerLamports: payer,
    managerLamports: manager,
    eachWalletFloor: FLOOR,
    bufferRent: bufRent,
    existingBufferLamports: bufferAccount?.lamports ?? 0,
    permanentRentIncrease: extensionRent,
    extendBytes: needsExtend ? BYTES - capacity : 0,
    automaticResize: autoActive,
    remainingWrites: missing.length,
    setupDebit,
    estimatedFees,
    setupFee,
    writeFee,
    upgradeFee,
    outstandingRestoreLamports: obligations,
    restoreShortfall,
    positionGateReady: eligible,
    ...funding(payer, manager, setupDebit, estimatedFees),
  }
  return { report, setup, missing, written, ready: report.ready && eligible }
}
interface Pending {
  program: string
  sha256: string
  stage: string
  signature: string
  lastValidBlockHeight: number
}
async function reconcile(c: Connection) {
  const p = readJson('loader-pending.json') as Pending | undefined
  if (!p) return
  check(
    p.program === PROGRAM.toBase58() &&
      p.sha256 === HASH &&
      typeof p.signature === 'string' &&
      Number.isSafeInteger(p.lastValidBlockHeight),
    'Unrecognized pending transaction',
  )
  const state = (await c.getSignatureStatuses([p.signature], { searchTransactionHistory: true })).value[0]
  check(
    pendingSettled(state, state ? 0 : await c.getBlockHeight('finalized'), p.lastValidBlockHeight),
    'Prior ' + p.stage + ' signature is unresolved: ' + p.signature,
  )
  // The next finalized snapshot determines which instructions are still necessary.
  fs.unlinkSync(path.join(dir, 'loader-pending.json'))
}
async function submit(
  c: Connection,
  ixs: TransactionInstruction[],
  stage: string,
  maxFee: number,
  debit: number,
  payer: Keypair,
  manager: Keypair,
) {
  const last = await c.getLatestBlockhash('confirmed')
  const tx = transaction(last.blockhash, ixs)
  const [liveWallets, actualFee] = await Promise.all([
    c.getMultipleAccountsInfo([PAYER, MANAGER], 'confirmed'),
    fee(c, tx),
  ])
  check(actualFee <= maxFee, 'RPC fee increased; obtain a fresh preflight')
  check(
    funding(checkWallet(liveWallets[0]), checkWallet(liveWallets[1]), debit, actualFee).ready,
    'Signing would cross a wallet floor',
  )
  tx.sign(
    payer,
    ...(tx
      .compileMessage()
      .accountKeys.slice(0, tx.compileMessage().header.numRequiredSignatures)
      .some((k) => k.equals(MANAGER))
      ? [manager]
      : []),
  )
  const bs58 = require('bs58') as { encode: (b: Buffer) => string }
  const signature = bs58.encode(tx.signature!),
    wire = tx.serialize()
  save('loader-pending.json', {
    program: PROGRAM.toBase58(),
    sha256: HASH,
    stage,
    signature,
    lastValidBlockHeight: last.lastValidBlockHeight,
  })
  const sent = await c.sendRawTransaction(wire, {
    skipPreflight: false,
    preflightCommitment: 'confirmed',
    maxRetries: 3,
  })
  check(sent === signature, 'RPC returned a different transaction signature')
  const result = await confirmByPolling(c, signature, last.lastValidBlockHeight, 90_000)
  check(!result.err, stage + ' confirmation uncertain or failed: ' + signature + '; use resume')
  if (stage === 'upgrade')
    save('loader-final-signature.json', { program: PROGRAM.toBase58(), sha256: HASH, signature })
  // Keep the last confirmed intent across a process crash and replace it only after the next transaction is signed.
  return signature
}
export function reconcileBalances(
  pre: number[],
  post: number[],
  fee: number,
  p: number,
  m: number,
  b: number,
  d: number,
) {
  for (const i of [p, m, b, d]) {
    check(
      Number.isSafeInteger(pre[i]) && Number.isSafeInteger(post[i]),
      'Incomplete or imprecise account balances',
    )
  }
  const spill = pre[b] - (post[d] - pre[d])
  check(
    spill >= 0 &&
      post[b] === 0 &&
      post[p] === pre[p] + spill - fee &&
      post[m] === pre[m] &&
      post[p] >= FLOOR &&
      post[m] >= FLOOR,
    'Finalized refund or wallet floors differ',
  )
  return spill
}
export function pendingSettled(
  status: { confirmationStatus?: string } | null,
  finalizedHeight: number,
  expires: number,
) {
  return status ? status.confirmationStatus === 'finalized' : finalizedHeight > expires
}
async function verify(c: Connection, elf: Buffer, buffer: PublicKey, known?: string) {
  const { report } = await inspect(c, elf, buffer, 'finalized')
  check(
    report.programStatus === 'released' && report.existingBufferLamports === 0,
    'Finalized candidate and closed buffer are required',
  )
  const candidates = known
    ? [known]
    : (await c.getSignaturesForAddress(DATA, { limit: 20 }, 'finalized'))
        .filter((s) => !s.err && s.slot === report.deploymentSlot)
        .map((s) => s.signature)
  for (const signature of candidates) {
    const tx = await c.getParsedTransaction(signature, {
      commitment: 'finalized',
      maxSupportedTransactionVersion: 0,
    })
    if (!tx?.meta || tx.meta.err || tx.slot !== report.deploymentSlot) continue
    const found = tx.transaction.message.instructions.some((ix) => {
      if (!ix.programId.equals(LOADER) || !('parsed' in ix) || ix.parsed.type !== 'upgrade') return false
      const i = ix.parsed.info
      return (
        i.programAccount === PROGRAM.toBase58() &&
        i.programDataAccount === DATA.toBase58() &&
        i.authority === MANAGER.toBase58() &&
        i.bufferAccount === buffer.toBase58() &&
        i.spillAccount === PAYER.toBase58()
      )
    })
    if (!found) continue
    const accounts = tx.transaction.message.accountKeys
    const index = (key: PublicKey) => {
      const i = accounts.findIndex((a) => a.pubkey.equals(key))
      check(i >= 0, 'Incomplete account balances')
      return i
    }
    const [p, m, b, d] = [PAYER, MANAGER, buffer, DATA].map(index)
    const { preBalances: pre, postBalances: post, fee } = tx.meta
    check(accounts[0].pubkey.equals(PAYER) && accounts[m].signer, 'Unexpected upgrade payer or authority')
    const spill = reconcileBalances(pre, post, fee, p, m, b, d)
    return {
      program: PROGRAM.toBase58(),
      programData: DATA.toBase58(),
      authority: MANAGER.toBase58(),
      sha256: HASH,
      candidateSha256: HASH,
      signature,
      slot: tx.slot,
      buffer: buffer.toBase58(),
      spill: PAYER.toBase58(),
      spillLamports: spill,
      feeLamports: fee,
      payerLamports: post[p],
      managerLamports: post[m],
      eachWalletFloor: FLOOR,
    }
  }
  throw Error('Finalized native upgrade with the pinned spill and buffer was not found')
}
export function getMode(args: string[]) {
  const mode = args[0] ?? 'preflight'
  check(
    args.length <= 1 && ['preflight', 'verify', 'execute', 'resume'].includes(mode),
    'Expected preflight, verify, execute, or resume',
  )
  return mode
}
async function main() {
  const mode = getMode(process.argv.slice(2)),
    elf = fs.readFileSync(elfFile)
  checkCandidate(elf)
  const c = new Connection(RPC_URL, 'confirmed')
  check((await c.getGenesisHash()) === GENESIS, 'Expected Solana mainnet genesis')
  const buffer = await bufferAddress()
  if (mode === 'verify') {
    console.log(JSON.stringify(await verify(c, elf, buffer), null, 2))
    return
  }
  const initial = await inspect(c, elf, buffer, 'finalized')
  console.log(
    JSON.stringify(
      { ...initial.report, readyToStart: initial.ready && initial.report.programStatus === 'baseline' },
      null,
      2,
    ),
  )
  if (mode === 'preflight') return
  if (initial.report.programStatus === 'baseline')
    check(initial.ready, 'Release funding or position gate is incomplete')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = path.join(dir, 'active.pid'),
    fd = fs.openSync(lock, 'wx', 0o600)
  try {
    fs.writeFileSync(fd, String(process.pid) + '\n')
    if (mode === 'execute') check(!readJson('loader-pending.json'), 'Existing intent requires resume')
    await reconcile(c)
    let plan = await inspect(c, elf, buffer, 'finalized')
    const localSignature = readJson('loader-final-signature.json')?.signature
    if (plan.report.programStatus === 'released') {
      const receipt = await verify(c, elf, buffer, localSignature)
      save('loader-receipt.json', receipt)
      console.log(JSON.stringify(receipt))
      return
    }
    check(plan.ready, 'Release funding or position gate changed')
    if (mode === 'execute') check(!plan.written, 'Existing release buffer requires resume')
    const payer = loadOrcaAuthKeypair(),
      manager = loadManagerKeypair()
    check(
      payer.publicKey.equals(PAYER) && manager.publicKey.equals(MANAGER),
      'Signing keys differ from pinned public identities',
    )
    if (plan.setup.length)
      await submit(
        c,
        plan.setup,
        'initialize/extend',
        plan.report.setupFee,
        plan.report.setupDebit,
        payer,
        manager,
      )
    for (const offset of plan.missing) {
      await submit(
        c,
        [writeInstruction(buffer, offset, elf.subarray(offset, offset + CHUNK))],
        'write ' + offset,
        plan.report.writeFee,
        0,
        payer,
        manager,
      )
    }
    plan = await inspect(c, elf, buffer, 'confirmed')
    check(
      plan.ready &&
        plan.report.programStatus === 'baseline' &&
        !plan.setup.length &&
        !plan.missing.length &&
        plan.written &&
        digest(plan.written) === HASH,
      'Complete and hash-matching Venue buffer required immediately before upgrade',
    )
    const signature = await submit(
      c,
      [upgradeInstruction(buffer)],
      'upgrade',
      plan.report.upgradeFee,
      0,
      payer,
      manager,
    )
    for (let i = 0; i < 60; i++) {
      const status = (await c.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0]
      if (status?.confirmationStatus === 'finalized') break
      await sleep(1_000)
    }
    const receipt = await verify(c, elf, buffer, signature)
    save('loader-receipt.json', receipt)
    fs.unlinkSync(path.join(dir, 'loader-pending.json'))
    console.log(JSON.stringify(receipt))
  } finally {
    fs.closeSync(fd)
    fs.unlinkSync(lock)
  }
}
if (import.meta.main)
  main().catch((error) => {
    console.error(String(error instanceof Error ? error.message : error).replace(/https?:\/\/\S+/g, '[RPC]'))
    process.exitCode = 1
  })

