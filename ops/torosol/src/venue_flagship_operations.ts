// Builds unsigned native v1 legs. Only the explicit submit command accepts a detached, externally signed wire.
import fs from 'node:fs'
import path from 'node:path'
import { PublicKey } from '@solana/web3.js'
import { inspectV1TransactionWire } from './lib_v1_atomic_claim'
import { conn, rpc, toroAta } from './lib/venue_release/operations'
import {
  finalizedFlagship,
  finishedFile,
  flagship,
  type FrozenFlagship,
  readState,
  requireFrozenFlagship,
} from './lib/venue_release/flagship_standby'
import {
  floor,
  hash,
  managerAddress,
  payerAddress,
  publishJson,
  readJournal,
  releaseDir,
  sideReturnBudget,
  takeWriterLock,
} from './lib/venue_release/journal'
import {
  ceiling,
  checkWire,
  environment,
  type Kind,
  observe,
  proposal,
  pullCashFloor,
  toSafe,
} from './lib/venue_release/flagship_operations'
import { ceil, unit } from './lib/venue_release/flagship_math'
import { inspectSigned } from './venue_release_positions'
import { withdrawalAndRestoreDelta } from './venue_flagship_standby'

const name = 'flagship-operations.json'
type Phase = 'prepared' | 'pulled' | 'restored'
interface Attempt {
  kind: Kind
  state: 'prepared' | 'failed' | 'expired' | 'confirmed'
  wireHash: string
  preparedSlot: number
  expires: number
  minimumPayerDelta: number
  signature?: string
  slot?: number
  payerDelta?: number
  fee?: number
  managerFeeAtoms?: string
}
interface Journal extends FrozenFlagship {
  version: 1
  phase: Phase
  delta: string
  maximumRestoreLamports: number
  maximumNavLamportsPerToro: string
  feeEpoch: number
  reviewBySlot: number
  attempts: Attempt[]
  pullSignature?: string
  restoreSignature?: string
}
const save = (j: Journal) => publishJson(name, j)
function journal(): Journal | null {
  const j = readState(name) as Journal | null
  if (
    j && (j.version !== 1 || !Array.isArray(j.attempts) || !/^[0-9a-f-]{36}$/.test(j.requestId) ||
      !Number.isSafeInteger(j.maximumRestoreLamports) || j.maximumRestoreLamports <= 0 ||
      !Object.entries(flagship).every(([k, v]) => j[k as keyof Journal] === v))
  ) throw Error('Unrecognized flagship journal')
  return j
}
function archive(j: Journal) {
  const previous = path.join(releaseDir, name),
    target = path.join(releaseDir, 'flagship-operations-' + j.requestId + '.json')
  if (fs.existsSync(target)) throw Error('Prior archived journal exists; reconcile both records')
  fs.renameSync(previous, target)
  const d = fs.openSync(releaseDir, 'r')
  try {
    fs.fsyncSync(d)
  } finally {
    fs.closeSync(d)
  }
}
function checkedRecord(j: Journal, f: FrozenFlagship) {
  if (
    j.requestId !== f.requestId || j.liquidity !== f.liquidity || j.tickLowerIndex !== f.tickLowerIndex ||
    j.tickUpperIndex !== f.tickUpperIndex
  ) throw Error('Frozen checkpoint and operation journal disagree')
}
function otherOperations() {
  const other = readJournal()
  if (other?.attempts.some((a) => a.state === 'pending')) {
    throw Error('Side transaction must be reconciled first')
  }
  return sideReturnBudget(other)
}
export const activeAttempt = (j: Journal) => {
  const active = j.attempts.filter((a) => a.state === 'prepared')
  if (active.length > 1) throw Error('More than one prepared message')
  return active[0]
}
async function build(
  kind: Kind,
  output: string | undefined,
  basis: number,
  explicitNav: string | undefined,
  preview: boolean,
) {
  if (!Number.isSafeInteger(basis) || basis < 1 || basis > 9500) throw Error('Use 1 to 9500 basis points')
  const f = preview ? await observe() : requireFrozenFlagship()
  if (!preview && (!output || fs.existsSync(output))) throw Error('Provide a new raw output filename')
  let j = preview ? null : journal()
  if (j && j.requestId !== f.requestId) {
    const terminal = readState(finishedFile)
    if (
      terminal?.requestId !== j.requestId || !['restored', 'unpulled'].includes(terminal.outcome) ||
      activeAttempt(j) ||
      (j.pullSignature && (!j.restoreSignature || j.phase !== 'restored'))
    ) throw Error('Previous request still has an obligation')
    archive(j)
    j = null
  }
  if (j) checkedRecord(j, f)
  if (j && activeAttempt(j)) throw Error('Existing message must be reconciled before preparing a new one')
  if (kind === 'pull' ? j?.pullSignature : !j?.pullSignature || j.restoreSignature) {
    throw Error('Invalid operation for recorded position')
  }
  otherOperations()
  const delta = j ? BigInt(j.delta) : BigInt(f.liquidity) * BigInt(basis) / 10000n
  const e = await environment(f, delta, kind)
  const nav = j
    ? BigInt(j.maximumNavLamportsPerToro)
    : explicitNav
    ? BigInt(explicitNav)
    : ceil(e.stake.totalLamports * unit * 10050n, e.stake.poolTokenSupply * 10000n)
  const cap = j ? BigInt(j.maximumRestoreLamports) : ceiling(e, nav)
  if (j && kind === 'pull' && (e.slot >= j.reviewBySlot || e.epoch !== j.feeEpoch)) {
    throw Error('Prior pull quote expired; retire unpulled request')
  }
  const p = await proposal(e, kind, nav, cap)
  const { stakeAfter, ...report } = p.check
  const proof = p.pair
    ? {
      slot: p.pair.slot,
      netPayerDelta: p.pair.payerDelta,
      standaloneReturnDebit: p.check.payerDelta - p.pair.payerDelta + 11000,
    }
    : undefined
  const summary = {
    mode: preview ? 'unsigned read-only' : 'prepared',
    requestId: f.requestId,
    position: f.position,
    ticks: [f.tickLowerIndex, f.tickUpperIndex],
    originalLiquidity: f.liquidity,
    delta: String(delta),
    maximumRestoreLamports: toSafe(cap),
    maximumNavLamportsPerToro: String(nav),
    feeEpoch: e.epoch,
    expectedFee: 11000,
    wireBytes: p.tx.txBytesLength,
    requiredSigners: p.tx.signerPubkeys,
    leg: report,
    pairedReturn: proof,
  }
  if (!preview) {
    checkedRecord({ ...f } as Journal, requireFrozenFlagship())
    if (!j) {
      j = {
        ...f,
        version: 1,
        delta: String(delta),
        phase: 'prepared',
        maximumRestoreLamports: toSafe(cap),
        maximumNavLamportsPerToro: String(nav),
        feeEpoch: e.epoch,
        reviewBySlot: e.slot + 900,
        attempts: [],
      }
    }
    j.phase = 'prepared'
    j.attempts.push({
      kind,
      state: 'prepared',
      wireHash: hash(p.tx.messageBytes),
      preparedSlot: e.slot,
      expires: p.block.lastValidBlockHeight,
      minimumPayerDelta: kind === 'pull' ? toSafe(pullCashFloor(e).delta) : -toSafe(cap),
    })
    save(j)
    fs.writeFileSync(output!, Buffer.from(p.tx.serializedTx), { flag: 'wx', mode: 0o600 })
  }
  return summary
}
async function receipt(j: Journal, a: Attempt, sig: string) {
  if (a.signature && a.signature !== sig) throw Error('Signature differs from submitted message')
  const t = await rpc('getTransaction', [sig, {
    encoding: 'base64',
    commitment: 'finalized',
    maxSupportedTransactionVersion: 1,
  }])
  if (!t) throw Error('Finalized transaction unavailable')
  const { id, decoded } = inspectSigned(a, Buffer.from(t.transaction[0], 'base64'))
  if (id !== sig || !t.meta || t.slot < a.preparedSlot) throw Error('Invalid finalized receipt')
  a.signature = id
  a.slot = t.slot
  if (t.meta.err) {
    a.state = 'failed'
    j.phase = j.pullSignature ? 'pulled' : 'prepared'
    save(j)
    return { state: a.state, signature: id, error: t.meta.err }
  }
  const diff = withdrawalAndRestoreDelta(
    t.meta.logMessages,
    a.kind === 'pull' ? 'LiquidityDecreased' : 'LiquidityIncreased',
    j,
  )
  if (diff !== BigInt(j.delta)) throw Error('Finalized liquidity event differs from exact intended change')
  const pi = decoded.staticAddresses.indexOf(payerAddress),
    mi = decoded.staticAddresses.indexOf(managerAddress),
    ti = decoded.staticAddresses.indexOf(toroAta.toString())
  const token = (rows: any[]) => BigInt(rows.find((r) => r.accountIndex === ti)?.uiTokenAmount?.amount ?? '-1')
  if (pi !== 0 || mi < 0 || ti < 0) throw Error('Unexpected operator accounts')
  const cash = t.meta.postBalances[pi] - t.meta.preBalances[pi]
  const expected = BigInt(j.liquidity) - (a.kind === 'pull' ? diff : 0n)
  const state = await finalizedFlagship(conn, t.slot)
  if (
    state.tickLowerIndex !== j.tickLowerIndex || state.tickUpperIndex !== j.tickUpperIndex ||
    BigInt(state.liquidity) !== expected
  ) {
    throw Error('LP no longer matches the finalized event and checkpoint')
  }
  if (
    t.meta.postBalances[pi] < floor || t.meta.postBalances[mi] < floor ||
    t.meta.postBalances[mi] !== t.meta.preBalances[mi] ||
    token(t.meta.preTokenBalances) < 0n || token(t.meta.postTokenBalances) < token(t.meta.preTokenBalances) ||
    t.meta.fee !== 11000 || cash < a.minimumPayerDelta
  ) throw Error('Finalized wallet, fee or dedicated proceeds did not match prepared bounds')
  a.payerDelta = cash
  a.fee = t.meta.fee
  a.managerFeeAtoms = String(token(t.meta.postTokenBalances) - token(t.meta.preTokenBalances))
  a.state = 'confirmed'
  if (a.kind === 'pull') {
    j.pullSignature = id
    j.phase = 'pulled'
  } else {
    j.restoreSignature = id
    j.phase = 'restored'
  }
  save(j)
  return {
    state: a.state,
    phase: j.phase,
    slot: t.slot,
    signature: id,
    liquidity: String(expected),
    payerDelta: cash,
    fee: a.fee,
    managerFeeAtoms: a.managerFeeAtoms,
  }
}
async function reconcile(j: Journal, sig?: string) {
  const a = activeAttempt(j)
  if (!a) return { phase: j.phase, attempts: j.attempts }
  if (sig && a.signature && sig !== a.signature) throw Error('Signature differs from recorded submission')
  const known = sig ?? a.signature
  if (known) {
    const s = (await conn.getSignatureStatuses([known], { searchTransactionHistory: true })).value[0]
    if (s?.confirmationStatus === 'finalized') return receipt(j, a, known)
    if (s) return { signature: known, state: s.confirmationStatus }
  }
  if (await conn.getBlockHeight('finalized') <= a.expires) {
    throw Error('Message still valid; wait for finalized history')
  }
  // Detached wires may have been submitted externally. Search the mandatory NFT position across the entire validity period.
  let before: string | undefined
  for (let page = 0; page < 40; page++) {
    const rows = await conn.getSignaturesForAddress(
      new PublicKey(j.position),
      { limit: 100, before },
      'finalized',
    )
    for (const row of rows) {
      if (row.slot < a.preparedSlot) break
      const tx = await rpc('getTransaction', [row.signature, {
        encoding: 'base64',
        commitment: 'finalized',
        maxSupportedTransactionVersion: 1,
      }])
      if (!tx) throw Error('Missing finalized transaction; use archival RPC before marking expired')
      const raw = Buffer.from(tx.transaction[0], 'base64')
      if (
        raw[0] === 0x81 && hash(raw.subarray(0, inspectV1TransactionWire(raw).messageBytesLen)) === a.wireHash
      ) return receipt(j, a, row.signature)
    }
    if (rows.length < 100 || rows.at(-1)!.slot < a.preparedSlot) {
      if (await conn.getFirstAvailableBlock() > a.preparedSlot) {
        throw Error('RPC does not retain the complete preparation window')
      }
      a.state = 'expired'
      j.phase = j.pullSignature ? 'pulled' : 'prepared'
      save(j)
      return { expired: true, phase: j.phase }
    }
    before = rows.at(-1)!.signature
  }
  throw Error('Use archival history to reconcile the dense validity window')
}
async function submit(j: Journal, file: string) {
  const a = activeAttempt(j)
  if (!a) throw Error('No active prepared message')
  const f = requireFrozenFlagship()
  checkedRecord(j, f)
  otherOperations()
  const raw = fs.readFileSync(file), { id } = inspectSigned(a, raw)
  if (a.signature && a.signature !== id) throw Error('Existing signed submission differs')
  if (a.signature && (await conn.getSignatureStatuses([id], { searchTransactionHistory: true })).value[0]) {
    return reconcile(j, id)
  }
  if (await conn.getBlockHeight('finalized') > a.expires) {
    throw Error('Message expired; reconcile before retrying')
  }
  const e = await environment(f, BigInt(j.delta), a.kind),
    nav = BigInt(j.maximumNavLamportsPerToro),
    cap = BigInt(j.maximumRestoreLamports)
  if (a.kind === 'pull' && (e.slot >= j.reviewBySlot || e.epoch !== j.feeEpoch)) {
    throw Error('Review deadline or fee epoch passed')
  }
  await proposal(e, a.kind, nav, cap) // Reprove opposite leg for a withdrawal with the current stake pool and frozen NFT.
  const sim = await checkWire(e, a.kind, raw, true, cap)
  if (sim.payerDelta < a.minimumPayerDelta) throw Error('Signed simulation violates frozen cash bound')
  checkedRecord(j, requireFrozenFlagship())
  a.signature = id
  save(j)
  const sent = await rpc('sendTransaction', [raw.toString('base64'), {
    encoding: 'base64',
    skipPreflight: false,
    preflightCommitment: 'confirmed',
    minContextSlot: sim.slot,
    maxRetries: 2,
  }])
  if (sent !== id) throw Error('Unexpected signature; reconcile the recorded message')
  return { signature: id, state: 'submitted' }
}
async function main(argv: string[]) {
  const [cmd, kind] = argv,
    opt = (flag: string) => argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined
  if (cmd === 'preview') {
    return build('pull', undefined, Number(opt('--bps') ?? 9500), opt('--max-nav-atoms'), true)
  }
  if (cmd === 'status') return journal() ?? { phase: 'unstarted' }
  const unlock = takeWriterLock()
  try {
    if (cmd === 'prepare' && (kind === 'pull' || kind === 'restore')) {
      return await build(kind, opt('--out'), Number(opt('--bps') ?? 9500), opt('--max-nav-atoms'), false)
    }
    const j = journal()
    if (!j) throw Error('No operation journal')
    if (cmd === 'reconcile') return await reconcile(j, kind)
    if (cmd === 'submit' && kind) return await submit(j, kind)
    if (cmd === 'retire-unpulled') {
      const f = requireFrozenFlagship()
      checkedRecord(j, f)
      if (
        j.pullSignature || activeAttempt(j) || j.attempts.some((a) => !['failed', 'expired'].includes(a.state))
      ) throw Error('Unresolved pull or return')
      await environment(f, BigInt(j.delta), 'pull')
      archive(j)
      return { requestId: j.requestId, retired: true }
    }
    throw Error(
      'Use preview, status, prepare pull|restore --out FILE, submit SIGNED_FILE, reconcile [SIGNATURE], or retire-unpulled',
    )
  } finally {
    unlock()
  }
}
if (import.meta.main) {
  main(process.argv.slice(2)).then((x) => console.log(JSON.stringify(x, null, 2))).catch((e) => {
    console.error(String(e instanceof Error ? e.message : e).replace(/https?:\/\/\S+/g, '[RPC]'))
    process.exitCode = 1
  })
}

