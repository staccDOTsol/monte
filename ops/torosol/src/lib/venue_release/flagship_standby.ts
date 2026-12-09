// Process-local writer tracking plus a persisted request shared by the keeper, fleet and release runner.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { Connection, PublicKey, type TransactionInstruction } from '@solana/web3.js'
import { candidate, managerAddress, publishJson, releaseDir, venue } from './journal'
import { parsePosition } from '../../whirlpool'

export const flagship = {
  program: venue,
  candidateSha256: candidate,
  authority: managerAddress,
  position: '88MWfACMczt7nw7EVgWZbbamprqEkq8YQz6N9PJzPCpB',
  pool: '3m5V1UfeYiFUiMRQxvdZQv6kktUcSCHzbMa4HsVSt2Up',
  nftMint: '7CkdegakcWSL4PA2zeWNUDp7QUpWqG8vTJZErit7CC3X',
  nftAccount: 'EMDNQpZEWUAABFHjp1f8LAbNDzCRBbSExASjLSRWJuPf',
}
const whirlpoolProgram = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc'
const tokenPrograms = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
]
export const requestFile = 'flagship-request.json',
  checkpointFile = 'flagship-checkpoint.json',
  finishedFile = 'flagship-restored.json'
export type Role = 'keeper' | 'fleet'
export const roles: Role[] = ['keeper', 'fleet']
export const ackFile = (role: Role) => 'flagship-' + role + '-ack.json'
export interface FrozenFlagship {
  requestId: string
  program: string
  candidateSha256: string
  position: string
  pool: string
  nftMint: string
  nftAccount: string
  authority: string
  slot: number
  tickLowerIndex: number
  tickUpperIndex: number
  liquidity: string
}
export function readState(name: string) {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(releaseDir, name), 'utf8'))
    if (!record || typeof record !== 'object' || Array.isArray(record))
      throw Error('Malformed release state: ' + name)
    return record
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
function pinned(record: Record<string, unknown>) {
  return Object.entries(flagship).every(([key, value]) => record[key] === value)
}
export function enforceHold(
  req: Record<string, any> | null,
  end: Record<string, any> | null,
  checkpoint: Record<string, any> | null,
): { requestId: string } | null {
  if (!req) {
    if (
      checkpoint &&
      (!end ||
        end.requestId !== checkpoint.requestId ||
        !pinned(end) ||
        !['restored', 'unpulled'].includes(end.outcome))
    )
      throw Error('Outstanding checkpoint is missing its standby request')
    return null
  }
  if (!pinned(req) || typeof req.requestId !== 'string' || !/^[0-9a-f-]{36}$/.test(req.requestId))
    throw Error('Invalid flagship standby request')
  if (end?.requestId === req.requestId) {
    if (!pinned(end) || !Number.isSafeInteger(end.slot) || !['restored', 'unpulled'].includes(end.outcome))
      throw Error('Invalid flagship restoration receipt')
    return null
  }
  return { requestId: req.requestId }
}
export function activeRequest() {
  return enforceHold(readState(requestFile), readState(finishedFile), readState(checkpointFile))
}
const guardedAccounts = new Set([flagship.position, flagship.nftMint, flagship.nftAccount])
export const writesFlagship = (ixs: TransactionInstruction[]) =>
  ixs.some((ix) => ix.keys.some((k) => k.isWritable && guardedAccounts.has(k.pubkey.toBase58())))
let inFlight = 0,
  admittedPairDepth = 0,
  latestSentExpiry = 0
export function registerFlagshipSend(
  ixs: TransactionInstruction[],
  expiry: number,
  opts?: { allowAdmittedPair?: boolean },
) {
  if (!writesFlagship(ixs)) return undefined
  if (activeRequest() && !(opts?.allowAdmittedPair && admittedPairDepth > 0))
    throw Error('Flagship NFT is held for the Venue release')
  latestSentExpiry = Math.max(latestSentExpiry, expiry)
  inFlight++
  return () => {
    inFlight--
  }
}
export async function runAdmittedFlagshipPair<T>(fn: () => Promise<T>): Promise<T> {
  if (admittedPairDepth === 0 && activeRequest()) throw Error('Flagship NFT is held for the Venue release')
  admittedPairDepth++
  inFlight++
  try {
    return await fn()
  } finally {
    admittedPairDepth--
    inFlight--
  }
}
export function flagshipStandbyInFlight() {
  return { inFlight, admittedPairDepth, latestSentExpiry }
}
// One call per loop. Bad local state blocks the protected branch without starving unrelated work.
export async function observeFlagshipStandby(conn: Connection, role: Role): Promise<boolean> {
  try {
    const req = activeRequest()
    if (!req) return false
    if (inFlight > 0) return true
    const ack = readState(ackFile(role))
    if (ack?.requestId === req.requestId && ack.pid === process.pid) return true
    const recent = await conn.getLatestBlockhashAndContext('processed')
    if (activeRequest()?.requestId === req.requestId && inFlight === 0)
      publishJson(ackFile(role), {
        requestId: req.requestId,
        pid: process.pid,
        role,
        observedSlot: recent.context.slot,
        // Covers earlier asynchronous submissions with an uncertain outcome and old binaries before restart.
        lastPossibleBlockHeight: Math.max(latestSentExpiry, recent.value.lastValidBlockHeight),
      })
    return true
  } catch {
    return true
  }
}
function jobPid(role: Role) {
  try {
    const name = 'gui/' + process.getuid!() + '/com.stacc.torosol.' + role
    const s = execFileSync('/bin/launchctl', ['print', name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return Number(/^\s*pid = (\d+)\s*$/m.exec(s)?.[1]) || null
  } catch {
    return null
  }
}
function isJobChild(pid: number, job: number | null) {
  if (!job || !Number.isSafeInteger(pid) || pid < 1) return false
  try {
    for (let i = 0; i < 12 && pid > 1; i++) {
      if (pid === job) return true
      pid = Number(
        execFileSync('/bin/ps', ['-p', String(pid), '-o', 'ppid='], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim(),
      )
    }
  } catch {}
  return false
}
export function writerStatus(reqId: string, role: Role) {
  const ack = readState(ackFile(role)),
    launchPid = jobPid(role)
  const ready =
    ack?.requestId === reqId &&
    ack.role === role &&
    Number.isSafeInteger(ack.lastPossibleBlockHeight) &&
    isJobChild(ack.pid, launchPid)
  return {
    role,
    launchPid,
    ackPid: ready ? Number(ack.pid) : null,
    fence: ready ? Number(ack.lastPossibleBlockHeight) : null,
  }
}
export function requireFrozenFlagship(): FrozenFlagship {
  const req = activeRequest(),
    checkpoint = readState(checkpointFile)
  if (
    !req ||
    checkpoint?.requestId !== req.requestId ||
    !pinned(checkpoint) ||
    !Number.isSafeInteger(checkpoint.slot) ||
    !Number.isSafeInteger(checkpoint.tickLowerIndex) ||
    !Number.isSafeInteger(checkpoint.tickUpperIndex) ||
    checkpoint.tickLowerIndex >= checkpoint.tickUpperIndex ||
    !/^\d+$/.test(checkpoint.liquidity) ||
    BigInt(checkpoint.liquidity) <= 0n
  )
    throw Error('A verified frozen flagship checkpoint is required')
  for (const role of roles) {
    const identity = writerStatus(req.requestId, role)
    if (!identity.ackPid || checkpoint.writerPids?.[role] !== identity.ackPid)
      throw Error('A standby writer restarted; wait for acknowledgments and renew the freeze')
  }
  return checkpoint
}
export async function finalizedFlagship(conn: Connection, minContextSlot?: number) {
  const loc = [flagship.position, flagship.nftAccount, flagship.nftMint, flagship.authority].map(
    (s) => new PublicKey(s),
  )
  const { context, value } = await conn.getMultipleAccountsInfoAndContext(loc, {
    commitment: 'finalized',
    minContextSlot,
  })
  const [account, nft, mint, manager] = value
  if (
    !manager ||
    manager.owner.toBase58() !== '11111111111111111111111111111111' ||
    !account ||
    account.owner.toBase58() !== whirlpoolProgram ||
    !nft ||
    !mint ||
    !nft.owner.equals(mint.owner) ||
    !tokenPrograms.includes(nft.owner.toBase58()) ||
    nft.data.length < 165 ||
    !nft.data.subarray(0, 32).equals(loc[2].toBuffer()) ||
    new PublicKey(nft.data.subarray(32, 64)).toBase58() !== flagship.authority ||
    nft.data.readBigUInt64LE(64) !== 1n ||
    nft.data.readUInt32LE(72) !== 0 ||
    nft.data[108] !== 1 ||
    mint.data.length < 82 ||
    mint.data.readBigUInt64LE(36) !== 1n ||
    mint.data[44] !== 0
  )
    throw Error('Canonical position NFT ownership, mint or delegate has changed')
  const p = parsePosition(account.data)
  if (p.whirlpool.toBase58() !== flagship.pool || !p.positionMint.equals(loc[2]))
    throw Error('Flagship position binding changed')
  return {
    slot: context.slot,
    tickLowerIndex: p.tickLowerIndex,
    tickUpperIndex: p.tickUpperIndex,
    liquidity: String(p.liquidity),
    managerLamports: manager.lamports,
  }
}
export function samePosition(
  a: { tickLowerIndex: number; tickUpperIndex: number; liquidity: string },
  b: typeof a,
) {
  return (
    a.liquidity === b.liquidity &&
    a.tickLowerIndex === b.tickLowerIndex &&
    a.tickUpperIndex === b.tickUpperIndex
  )
}

