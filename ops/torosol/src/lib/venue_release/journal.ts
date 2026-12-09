import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { STATE_DIR } from '../../config'

export const venue = '9ENg28pf5XrzQb9syLZyb9VWmUT4widnNyR3aaCN43k7'
export const programData = 'FojdqmywCxCFtv57pFUmE45R5modN1YgaP2LJ2UH8mTp'
export const candidate = '563de85ad7eb19ac3b2ed9971af32bac642ff04cac389cbb5428b0e79474f52f'
export const currentHash = 'fd7b9ede1d8f7ad035c925457d6d43510c0179d9f9842f735965ea0ccc0ee4b4'
export const planHash = '8ff3e19effa702cc3286cbcfefcab862974bfbecd184e81e27477f31a399e695'
export const payerAddress = '12Nqk2jyA3XNe3rPxAaLFixytmohnMrBfCsdwrCfWNm2'
export const managerAddress = '331nEBz4i3XjyaUHVyHnpw9xBoW7D6P1qMPnUPd76Mth'
export const floor = 250_000_000
export const releaseDir = path.join(STATE_DIR, 'blender_venue_release_20261203')
const journalFile = path.join(releaseDir, 'position-journal.json')
const planFile = path.join(
  STATE_DIR,
  '../../blender-vaults/docs/receipts/blender-venue-funding-2026-12-03.json',
)
export const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
export interface Row {
  position: string
  originalLiquidity: string
  withdrawAndReturnLiquidity: string
  trimPercent: number
  sellMinLamports: string
  buyMaxLamports: string
  toroFeeAtoms: number
}
export interface Plan {
  sideTrimPercent?: 90
  program: string
  candidate: { sha256: string; bytes: number }
  positions: Row[]
  orca: { sideFeeSources: { position: string; netToroAtoms: string }[] }
  programLamports: { estimatedSuccessfulDeployFees: number }
  walletLamports: { emptyAtasSimulated: number }
}
export function readPlan(sideTrimPercent?: 90): Plan {
  if (sideTrimPercent !== undefined && sideTrimPercent !== 90) throw Error('Unsupported Venue trim size')
  const bytes = fs.readFileSync(planFile)
  if (hash(bytes) !== planHash) throw Error('Venue funding receipt changed; review the new plan')
  const plan: Plan = JSON.parse(bytes.toString())
  if (
    plan.program !== venue ||
    plan.candidate.sha256 !== candidate ||
    plan.positions.length !== 45 ||
    new Set(plan.positions.map((r) => r.position)).size !== 45
  )
    throw Error('Invalid Venue funding plan')
  for (const row of plan.positions)
    if (
      BigInt(row.withdrawAndReturnLiquidity) <= 0n ||
      100n * BigInt(row.withdrawAndReturnLiquidity) > 60n * BigInt(row.originalLiquidity)
    )
      throw Error('Invalid liquidity amount')
  if (sideTrimPercent === 90) {
    plan.sideTrimPercent = sideTrimPercent
    for (const row of plan.positions) {
      // Keep the separate mixed position at its original, fee-budgeted size.
      if (row.trimPercent !== 60) continue
      row.trimPercent = sideTrimPercent
      row.withdrawAndReturnLiquidity = String((BigInt(row.originalLiquidity) * 90n) / 100n)
    }
  }
  return plan
}
export type Kind = 'claim' | 'pull' | 'close' | 'restore'
export interface Intent {
  kind: Kind
  subjects: string[]
  preLiquidity?: string
  postLiquidity?: string
  returnCeiling?: string
  sideAccount?: string
  toroAccount?: string
}
export interface Attempt extends Intent {
  id: string
  wireHash: string
  expires: number
  preparedSlot: number
  signature?: string
  minPayerDelta: number
  minToroDelta: string
  state: 'pending' | 'confirmed' | 'failed' | 'expired'
  toroDelta?: string
  sideDelta?: string
  slot?: number
  debitLamports?: number
}
export interface Journal {
  sideTrimPercent?: 90
  version: 1
  planHash: string
  mode: 'funding' | 'restoring' | 'restored'
  startingToro: string
  pricing?: {
    slot: number
    claims: string
    excluded: { position: string; reason: string }[]
    minimumProceeds: number
    worstRestorationDebit: number
    rows: { position: string; slot: number; minimumProceeds: number; worstRestorationDebit: number; returnCeiling?: string }[]
  }
  attempts: Attempt[]
}
export function newJournal(toro: bigint, sideTrimPercent?: 90): Journal {
  return { version: 1, planHash, sideTrimPercent, mode: 'funding', startingToro: String(toro), attempts: [] }
}
export function readJournal(): Journal | null {
  if (!fs.existsSync(journalFile)) return null
  const j: Journal = JSON.parse(fs.readFileSync(journalFile, 'utf8'))
  if (j.version !== 1 || j.planHash !== planHash || !Array.isArray(j.attempts) ||
      (j.sideTrimPercent !== undefined && j.sideTrimPercent !== 90))
    throw Error('Release journal mismatch')
  return j
}
/** Cash reserved for returning the flagship NFT after a finalized withdrawal. */
export function flagshipReturnBudget(state?: {
  version: number
  requestId: string
  phase: string
  maximumRestoreLamports?: number | string
  pullSignature?: string
  restoreSignature?: string
}): number {
  if (!state) return 0
  if (state.version !== 1 || !state.requestId) throw Error('Unknown flagship release record')
  if (state.phase === 'restored' && state.pullSignature && state.restoreSignature) return 0
  const cap = Number(state.maximumRestoreLamports)
  if (state.phase === 'pulled' && state.pullSignature && !state.restoreSignature && Number.isSafeInteger(cap) && cap > 0)
    return cap
  throw Error('Flagship operation must be reconciled before using release funds')
}
export function flagshipObligation() {
  const filename = path.join(releaseDir, 'flagship-operations.json')
  return flagshipReturnBudget(fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : undefined)
}
export function sideReturnBudget(j: Journal | null) {
  if (!j) return 0
  let total = 0
  for (const attempt of j.attempts) {
    if (attempt.kind !== 'pull' || attempt.state !== 'confirmed') continue
    const position = attempt.subjects[0]!
    if (completed(j, 'restore', position)) continue
    const row = j.pricing?.rows.find(r => r.position === position)
    if (!row || !Number.isSafeInteger(row.worstRestorationDebit) || row.worstRestorationDebit < 0)
      throw Error('Missing side position restoration budget')
    total += row.worstRestorationDebit
  }
  return total
}
export function publishJson(name: string, data: unknown) {
  fs.mkdirSync(releaseDir, { recursive: true, mode: 0o700 })
  const file = path.join(releaseDir, name),
    tmp = file + '.' + process.pid + '.tmp'
  const fd = fs.openSync(tmp, 'w', 0o600)
  try {
    fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n')
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmp, file)
  const directory = fs.openSync(releaseDir, 'r')
  try {
    fs.fsyncSync(directory)
  } finally {
    fs.closeSync(directory)
  }
}
export const saveJournal = (j: Journal) => publishJson('position-journal.json', j)
export function completed(j: Journal, kind: Kind, address: string) {
  return j.attempts.some((a) => a.state === 'confirmed' && a.kind === kind && a.subjects.includes(address))
}
export function outstanding(plan: Plan, j: Journal) {
  return plan.positions.filter(
    (r) => completed(j, 'pull', r.position) && !completed(j, 'restore', r.position),
  )
}
export function availableToro(j: Journal, current: bigint) {
  const credited = j.attempts.reduce(
    (sum, a) => (a.state === 'confirmed' ? sum + BigInt(a.toroDelta ?? '0') : sum),
    0n,
  )
  const available = current - BigInt(j.startingToro)
  return credited < available ? credited : available
}
export function gateState(phase: 'pending' | 'funded' | 'restored', plan: Plan, j: Journal) {
  const n = outstanding(plan, j).length
  if (phase !== 'pending' && j.attempts.some((a) => a.state === 'pending'))
    throw Error('Unreconciled transaction')
  if (phase === 'restored' && n) throw Error('Outstanding positions')
  return {
    program: venue,
    candidateSha256: candidate,
    planHash,
    phase,
    withdrawalsOutstanding: n,
  }
}
export function publishGate(phase: 'pending' | 'funded' | 'restored', plan: Plan, j: Journal) {
  publishJson('position-gate.json', gateState(phase, plan, j))
}
export function takeWriterLock() {
  fs.mkdirSync(releaseDir, { recursive: true, mode: 0o700 })
  const file = path.join(releaseDir, 'active.pid')
  // This pathname is shared with the loader. A crash leaves an explicit recovery signal.
  const fd = fs.openSync(file, 'wx', 0o600)
  try {
    fs.writeFileSync(fd, String(process.pid))
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  return () => {
    if (fs.readFileSync(file, 'utf8').trim() === String(process.pid)) fs.unlinkSync(file)
  }
}

