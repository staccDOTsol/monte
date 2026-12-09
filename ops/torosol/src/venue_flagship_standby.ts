// Default status is read-only. All subcommands are local coordination or finalized-chain checks.
import { createHash, randomUUID } from 'node:crypto'
import { Connection, PublicKey } from '@solana/web3.js'
import { RPC_URL } from './config'
import { publishJson, takeWriterLock } from './lib/venue_release/journal'
import {
  writerStatus,
  activeRequest,
  checkpointFile,
  finalizedFlagship,
  finishedFile,
  flagship,
  readState,
  requestFile,
  requireFrozenFlagship,
  roles,
  samePosition,
  type FrozenFlagship,
} from './lib/venue_release/flagship_standby'
const whir = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc'
const c = new Connection(RPC_URL, 'finalized')
function requireValue(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg)
}
function readOps(id: string) {
  const j = readState('flagship-operations.json')
  if (j && j.requestId !== id) {
    const prior = readState(finishedFile)
    if (prior?.requestId === j.requestId && ['restored', 'unpulled'].includes(prior.outcome)) return null
  }
  if (j && (j.requestId !== id || !Array.isArray(j.attempts)))
    throw Error('Flagship operation journal does not belong to this request')
  return j
}
export function withdrawalAndRestoreDelta(
  logs: string[],
  kind: 'LiquidityIncreased' | 'LiquidityDecreased',
  f: FrozenFlagship,
) {
  const expected = createHash('sha256')
    .update('event:' + kind)
    .digest()
    .subarray(0, 8)
  const stack: string[] = []
  const found: bigint[] = []
  for (const line of logs) {
    const enter = /^Program (\w+) invoke \[(\d+)\]$/.exec(line)
    if (enter) {
      stack.length = Number(enter[2]) - 1
      stack.push(enter[1]!)
      continue
    }
    const exit = /^Program (\w+) (success|failed:)/.exec(line)
    if (exit) {
      if (stack.at(-1) === exit[1]) stack.pop()
      continue
    }
    if (stack.at(-1) !== whir || !line.startsWith('Program data: ')) continue
    const raw = Buffer.from(line.slice(14), 'base64')
    if (
      raw.length !== 128 ||
      !raw.subarray(0, 8).equals(expected) ||
      !raw.subarray(8, 40).equals(new PublicKey(f.pool).toBuffer()) ||
      !raw.subarray(40, 72).equals(new PublicKey(f.position).toBuffer())
    )
      continue
    requireValue(
      raw.readInt32LE(72) === f.tickLowerIndex && raw.readInt32LE(76) === f.tickUpperIndex,
      'Receipt tick range differs',
    )
    found.push(raw.readBigUInt64LE(80) + (raw.readBigUInt64LE(88) << 64n))
  }
  requireValue(found.length === 1 && found[0]! > 0n, 'Missing unique Orca liquidity event')
  return found[0]!
}
async function evidence(sig: string, kind: 'LiquidityIncreased' | 'LiquidityDecreased', f: FrozenFlagship) {
  requireValue(/^[1-9A-HJ-NP-Za-km-z]{70,90}$/.test(sig), 'Invalid transaction signature')
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getTransaction',
      params: [sig, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 1 }],
    }),
  })
  const tx = (await res.json()).result
  requireValue(
    tx?.meta && tx.meta.err === null && tx.slot >= f.slot && tx.transaction.signatures[0] === sig,
    'Missing finalized successful transaction',
  )
  const keys = tx.transaction.message.accountKeys
  requireValue(
    keys.some((k: any) => k.pubkey === f.authority && k.signer) &&
      keys.some((k: any) => k.pubkey === f.position && k.writable),
    'Incorrect position or authority in transaction',
  )
  return { slot: Number(tx.slot), liquidity: withdrawalAndRestoreDelta(tx.meta.logMessages, kind, f) }
}
async function status() {
  const req = activeRequest()
  if (!req) return { active: false, lastReceipt: readState(finishedFile) }
  const height = await c.getBlockHeight('finalized'),
    writers = roles.map((r) => writerStatus(req.requestId, r)),
    f = readState(checkpointFile)
  const ready = writers.every((w) => w.ackPid && w.fence !== null && height > w.fence)
  return {
    active: true,
    requestId: req.requestId,
    writers,
    finalizedHeight: height,
    readyToFreeze: ready,
    checkpoint: f?.requestId === req.requestId ? f : null,
  }
}
export function minManagerLamports(args: string[]) {
  if (!args.length) return 0
  requireValue(
    args.length === 2 && args[0] === '--min-manager-sol' && /^(?:0|[1-9]\d*)(?:\.\d{1,9})?$/.test(args[1]!),
    'Expected --min-manager-sol with up to nine decimal places',
  )
  const [whole, frac = ''] = args[1]!.split('.')
  const n = Number(BigInt(whole!) * 1_000_000_000n + BigInt(frac.padEnd(9, '0')))
  requireValue(Number.isSafeInteger(n), 'Invalid manager threshold')
  return n
}
async function main() {
  const [mode = 'status', ...args] = process.argv.slice(2)
  if (mode === 'status' && !args.length) return status()
  const minManager = ['request', 'freeze'].includes(mode) ? minManagerLamports(args) : 0
  requireValue(
    ['request', 'freeze'].includes(mode) ||
      (mode === 'cancel-unpulled' && !args.length) ||
      (mode === 'finish' && args.length === 2),
    'Expected status, request, freeze, finish <pull signature> <restore signature>, or cancel-unpulled',
  )
  requireValue(
    (await c.getGenesisHash()) === '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
    'Expected Solana mainnet',
  )
  const unlock = takeWriterLock()
  try {
    const active = activeRequest()
    if (mode === 'request') {
      if (active) return { requestId: active.requestId, alreadyRequested: true }
      const snap = await finalizedFlagship(c)
      requireValue(
        snap.managerLamports >= minManager,
        'Finalized manager cash is below the requested threshold',
      )
      const req = {
        ...flagship,
        requestId: randomUUID(),
        minManagerLamports: minManager,
        requestSlot: snap.slot,
      }
      publishJson(requestFile, req)
      return req
    }
    requireValue(active, 'No active flagship standby request')
    const f = readState(checkpointFile),
      prior = f?.requestId === active.requestId ? f : null
    const observed = await status()
    if (mode !== 'cancel-unpulled' || prior)
      requireValue(
        observed.active && observed.readyToFreeze,
        'Waiting for both live daemon acknowledgments and finalized expiry of prior writes',
      )
    const snap = await finalizedFlagship(c, prior?.slot)
    if (mode === 'freeze') {
      if (!prior)
        requireValue(
          snap.managerLamports >= Math.max(minManager, readState(requestFile)?.minManagerLamports ?? 0),
          'Finalized manager cash is below the requested freeze threshold',
        )
      if (prior)
        requireValue(
          snap.tickLowerIndex === prior.tickLowerIndex && snap.tickUpperIndex === prior.tickUpperIndex,
          'Previously frozen tick range changed',
        )
      const checkpoint = {
        ...flagship,
        ...(prior ?? snap),
        requestId: active.requestId,
        writerPids: Object.fromEntries(observed.writers!.map((w) => [w.role, w.ackPid])),
      }
      publishJson(checkpointFile, checkpoint)
      return checkpoint
    }
    const ops = readOps(active.requestId)
    if (mode === 'cancel-unpulled') {
      requireValue(
        !ops ||
          (ops.attempts.every((a: any) => a.state === 'failed' || a.state === 'expired') &&
            ops.phase !== 'pulled' &&
            ops.phase !== 'restored'),
        'A prepared, successful or unresolved flagship operation exists',
      )
      requireValue(!prior || samePosition(snap, prior), 'Position changed since checkpoint')
      const receipt = { ...flagship, ...snap, requestId: active.requestId, outcome: 'unpulled' }
      publishJson(finishedFile, receipt)
      return receipt
    }
    const frozen = requireFrozenFlagship()
    requireValue(
      ops?.phase === 'restored' &&
        ops.attempts.filter((a: any) => a.state === 'confirmed').length === 2 &&
        ops.attempts.filter(
          (a: any) => a.state === 'confirmed' && a.kind === 'pull' && a.signature === args[0],
        ).length === 1 &&
        ops.attempts.filter(
          (a: any) => a.state === 'confirmed' && a.kind === 'restore' && a.signature === args[1],
        ).length === 1 &&
        ops.attempts.every((a: any) => a.state !== 'prepared'),
      'Both flagship journal legs must be reconciled before releasing standby',
    )
    const [from, to] = await Promise.all([
      evidence(args[0]!, 'LiquidityDecreased', frozen),
      evidence(args[1]!, 'LiquidityIncreased', frozen),
    ])
    requireValue(
      to.slot > from.slot &&
        to.liquidity === from.liquidity &&
        from.liquidity * 100n <= BigInt(frozen.liquidity) * 95n,
      'Withdrawn and restored liquidity differ',
    )
    const live = await finalizedFlagship(c, to.slot)
    requireValue(samePosition(frozen, live), 'Finalized liquidity or ticks differ from checkpoint')
    const receipt = {
      ...flagship,
      ...live,
      requestId: active.requestId,
      outcome: 'restored',
      pull: args[0],
      restore: args[1],
      liquidityRestored: String(to.liquidity),
    }
    publishJson(finishedFile, receipt)
    return receipt
  } finally {
    unlock()
  }
}
if (import.meta.main)
  main()
    .then((x) => console.log(JSON.stringify(x, null, 2)))
    .catch((e) => {
      console.error(String(e instanceof Error ? e.message : e).replace(/https?:\/\/\S+/g, '[RPC]'))
      process.exitCode = 1
    })

