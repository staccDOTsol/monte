// Venue release authority stays with the operator. All envelopes produced here are unsigned.
// An imported signature is accepted only for the exact reviewed message on finalized mainnet.
import fs from 'node:fs'
import path from 'node:path'
import { PublicKey } from '@solana/web3.js'
import { createRequire } from 'node:module'
const bs58: { encode(b: Uint8Array): string; decode(s: string): Uint8Array } = createRequire(import.meta.url)(
  'bs58',
)
import { inspectV1TransactionWire, verifyV1Signature } from './lib_v1_atomic_claim'
import { parsePosition } from './whirlpool'
import { ORCA_WHIRLPOOL_PROGRAM } from './config'
import {
  conn,
  context,
  eligibleClosures,
  closeBatch,
  payer,
  manager,
  sideCustodyAddress,
  sideCustodyAmount,
  sideCustodySetupRent,
  positionOperation,
  simulate,
  simulateWire,
  rpc,
  type Context,
} from './lib/venue_release/operations'
import {
  readPlan,
  planHash,
  readJournal,
  floor,
  managerAddress,
  payerAddress,
  programData,
  currentHash,
  candidate,
  hash,
  takeWriterLock,
  saveJournal,
  newJournal,
  publishGate,
  completed,
  outstanding,
  availableToro,
  flagshipObligation,
  type Journal,
  type Plan,
  type Kind,
  type Attempt,
} from './lib/venue_release/journal'

const estimatedLoaderFee = 3575740
async function balances(sideTrimPercent?: 90, minContextSlot?: number) {
  const result = await conn.getMultipleAccountsInfoAndContext(
    [payer, manager, sideCustodyAddress(sideTrimPercent), new PublicKey(programData)],
    { commitment: 'finalized', minContextSlot },
  )
  const [p, m, t, program] = result.value
  if (!p || !m || !program) throw Error('Missing release account')
  return {
    slot: result.context.slot,
    payer: p.lamports,
    manager: m.lamports,
    toro: sideCustodyAmount(t, sideTrimPercent),
    program,
  }
}
async function target(plan: Plan, b: Awaited<ReturnType<typeof balances>>) {
  if (b.program.data.readUInt32LE(0) !== 3 || !b.program.data.subarray(13, 45).equals(manager.toBuffer()))
    throw Error('Venue authority changed')
  const bytes = b.program.data.subarray(45)
  const deployed = hash(bytes) === candidate
  if (
    !deployed &&
    (hash(bytes.subarray(0, 239768)) !== currentHash || bytes.subarray(239768).some((v) => v !== 0))
  )
    throw Error('Venue binary changed')
  const [buffer, programRent] = await Promise.all([
    conn.getMinimumBalanceForRentExemption(plan.candidate.bytes + 37),
    conn.getMinimumBalanceForRentExemption(plan.candidate.bytes + 45),
  ])
  return {
    deployed,
    required: floor + buffer + Math.max(0, programRent - b.program.lamports) + estimatedLoaderFee,
  }
}
function resolveRow(plan: Plan, address: string) {
  const r = plan.positions.find((v) => v.position === address)
  if (!r) throw Error('Address outside frozen position plan')
  return r
}
async function matchingPositions(plan: Plan, ctx: Context, j: Journal | null, slot: number) {
  const accounts = await conn.getMultipleAccountsInfo(
    plan.positions.map((r) => new PublicKey(r.position)),
    { commitment: 'finalized', minContextSlot: slot },
  )
  return plan.positions.filter((row, i) => {
    const account = accounts[i],
      rig = ctx.rigs.get(row.position)
    if (!rig || !account?.owner.equals(ORCA_WHIRLPOOL_PROGRAM)) return false
    const p = parsePosition(account.data)
    const removed = j && completed(j, 'pull', row.position) && !completed(j, 'restore', row.position)
    const expected = BigInt(row.originalLiquidity) - (removed ? BigInt(row.withdrawAndReturnLiquidity) : 0n)
    return (
      p.whirlpool.equals(rig.whirlpool) && p.positionMint.equals(rig.positionMint) && p.liquidity === expected
    )
  })
}
async function status(plan: Plan, ctx: Context, j: Journal | null) {
  const [b, empty] = await Promise.all([balances(plan.sideTrimPercent), eligibleClosures()])
  const { required, deployed } = await target(plan, b)
  const remaining = plan.positions.filter((row) => !j || !completed(j, 'pull', row.position))
  const eligible = await matchingPositions(plan, ctx, j, b.slot)
  const frozen = remaining.reduce((n, r) => n + Number(r.sellMinLamports), 0)
  const retainedAllowance = remaining.length * 11000 + (remaining.length ? 8936823 : 0)
  const safeRent = empty.reduce((n, r) => n + r.lamports, 0) - Math.ceil(empty.length / 7) * 5000
  const claimFees =
    plan.orca.sideFeeSources.filter((r) => !j || !completed(j, 'claim', r.position)).length * 10000
  return {
    slot: b.slot,
    programUpgraded: deployed,
    payerLamports: b.payer,
    managerLamports: b.manager,
    requiredPayerLamports: required,
    positionsMatchingCheckpoint: eligible.length,
    plannedPositions: plan.positions.length,
    emptyAccounts: empty.length,
    conditionalRentAfterPulls: safeRent,
    outstanding: j ? outstanding(plan, j).length : 0,
    mode: j?.mode ?? 'unopened',
    pending: j?.attempts.find((a) => a.state === 'pending')?.id ?? null,
    // The journal never transfers the other wallet's SOL. This estimates the actual payer-only cash requirement.
    payerTopUpWithFrozenRoutes: Math.max(
      0,
      required - b.payer - frozen + retainedAllowance - safeRent + claimFees,
    ),
    directPayerTopUp: Math.max(0, required - b.payer),
  }
}
async function pairCheck(plan: Plan, ctx: Context, j?: Journal, subset?: Set<string>) {
  const remaining = plan.positions.filter(
    (r) => (!j || !completed(j, 'pull', r.position)) && (!subset || subset.has(r.position)),
  )
  const audit = async (row: Plan['positions'][number]) => {
    try {
      const sell = await positionOperation(ctx, row, 'pull', 0n, true)
      if (sell.minPayerDelta <= 0)
        throw Error('The bounded sale proceeds do not cover this row’s fees and setup rent')
      const pull = await simulate(ctx, sell, true)
      const buy = await positionOperation(
        ctx,
        row,
        'restore',
        0n,
        true,
        sell.returnCeiling,
        sell.checkedQuotes,
      )
      const restore = await simulate(ctx, buy, true)
      return {
        position: row.position,
        minimumPullPayerDelta: sell.minPayerDelta + (sell.custodySetupRent ?? 0),
        conditionalOnCustodySetup: sell.custodySetupRent ?? 0,
        canonicalReturnEstimate: buy.canonicalReturnEstimate ?? false,
        worstRestorePayerDelta: buy.minPayerDelta,
        returnCeiling: sell.returnCeiling!,
        maximumRestoreDebit: -buy.minPayerDelta +
          Number(BigInt(sell.returnCeiling!) - BigInt(buy.checkedQuotes!.buy.otherAmountThreshold)),
        pullPayerDelta: pull.payerDelta,
        restorePayerDelta: restore.payerDelta,
        toroNet: String(pull.toroDelta + restore.toroDelta),
        slot: Math.min(pull.slot, restore.slot),
      }
    } catch (e) {
      return { position: row.position, error: publicError(e) }
    }
  }
  const checks = []
  for (const row of remaining) {
    const check = await audit(row)
    checks.push(check)
    if (Bun.argv.includes('--progress')) console.error(JSON.stringify(check))
  }
  return checks
}
async function initialFunding(
  plan: Plan,
  ctx: Context,
  b: Awaited<ReturnType<typeof balances>>,
  subset?: Set<string>,
) {
  const report = await status(plan, ctx, null)
  if (
    report.programUpgraded ||
    report.positionsMatchingCheckpoint !== 45 ||
    b.payer < floor ||
    b.manager < floor
  )
    throw Error('Funding preflight failed: ' + JSON.stringify(report))
  const audited = await pairCheck(plan, ctx, undefined, subset)
  const checks = audited.filter((x) => !x.error)
  const excluded = audited.filter((x) => x.error).map((x) => ({ position: x.position, reason: x.error! }))
  if (!checks.length) throw Error('No eligible two-way route ' + JSON.stringify(excluded))
  let claims = 0n
  for (const f of plan.orca.sideFeeSources) {
    const op = await positionOperation(ctx, resolveRow(plan, f.position), 'claim', 0n)
    op.minToroDelta = BigInt(f.netToroAtoms)
    claims += (await simulate(ctx, op)).toroDelta
  }
  const latest = await balances(plan.sideTrimPercent)
  const fresh = await status(plan, ctx, null)
  if (
    fresh.programUpgraded ||
    fresh.positionsMatchingCheckpoint !== plan.positions.length ||
    latest.manager < floor ||
    latest.payer < floor
  )
    throw Error('Funding accounts changed before the plan could be frozen')
  const flagshipReserve = flagshipObligation()
  const allToro = checks.reduce((v, x) => v + BigInt(x.toroNet!), claims)
  const netPull = checks.reduce((v, x) => v + x.minimumPullPayerDelta!, 0)
  const netRestore = -checks.reduce((v, x) => v + x.maximumRestoreDebit!, 0)
  const growth = Math.max(
    0,
    (await conn.getMinimumBalanceForRentExemption(plan.candidate.bytes + 45)) - latest.program.lamports,
  )
  const custodyRent = await sideCustodySetupRent(plan.sideTrimPercent)
  const liquid =
    latest.payer + fresh.conditionalRentAfterPulls + netPull - plan.orca.sideFeeSources.length * 10000 - custodyRent
  if (
    allToro < 0n ||
    liquid < fresh.requiredPayerLamports ||
    liquid - growth - estimatedLoaderFee + netRestore < floor + flagshipReserve
  )
    throw Error(
      'Fresh round-trip budget does not cover the release and all restored principal ' +
        JSON.stringify({
          pairedPositions: checks.length,
          excluded,
          creditedToroAfter: String(allToro),
          additionalPayerAtPeak: Math.max(0, fresh.requiredPayerLamports - liquid),
          additionalAfterRestoration: Math.max(
            0,
            floor + flagshipReserve - (liquid - growth - estimatedLoaderFee + netRestore),
          ),
        }),
    )
  return {
    slot: latest.slot,
    claims: String(claims),
    excluded,
    minimumProceeds: netPull,
    worstRestorationDebit: -netRestore,
    rows: checks.map((x) => ({
      position: x.position,
      slot: x.slot!,
      minimumProceeds: x.minimumPullPayerDelta!,
      worstRestorationDebit: x.maximumRestoreDebit!,
      returnCeiling: x.returnCeiling!,
    })),
  }
}
async function assertPullFunding(plan: Plan, j: Journal, position: string, minimumProceeds: number) {
  if (minimumProceeds <= 0) throw Error('This withdrawal no longer releases positive SOL')
  const rows = j.pricing?.rows
  if (!rows?.length) throw Error('Missing the frozen paired prices')
  const [b, empty] = await Promise.all([balances(plan.sideTrimPercent), eligibleClosures()])
  const t = await target(plan, b)
  const netRent = empty.reduce((n, a) => n + a.lamports, 0) - Math.ceil(empty.length / 7) * 5000
  const remaining = rows.filter((r) => !completed(j, 'pull', r.position))
  const netProceeds = remaining.reduce(
    (v, r) => v + (r.position === position ? minimumProceeds : r.minimumProceeds),
    0,
  )
  const endCash = b.payer + netRent + netProceeds
  const costs = rows
    .filter((r) => !completed(j, 'restore', r.position))
    .reduce((v, r) => v + r.worstRestorationDebit, 0)
  const growth = Math.max(
    0,
    (await conn.getMinimumBalanceForRentExemption(plan.candidate.bytes + 45)) - b.program.lamports,
  )
  if (
    t.deployed ||
    b.payer < floor ||
    b.manager < floor ||
    endCash < t.required ||
    endCash - growth - estimatedLoaderFee - costs < floor + flagshipObligation() ||
    availableToro(j, b.toro) < 0n
  )
    throw Error('Current funds no longer cover the frozen release and exact return budget')
}
async function prepare(
  plan: Plan,
  ctx: Context,
  kind: Kind,
  address: string,
  out: string,
  subset?: Set<string>,
) {
  const b = await balances(plan.sideTrimPercent)
  let j = readJournal()
  if (!j) {
    const pricing = await initialFunding(plan, ctx, b, subset)
    j = newJournal((await balances(plan.sideTrimPercent)).toro, plan.sideTrimPercent)
    j.pricing = pricing
  }
  if (j.attempts.some((a) => a.state === 'pending'))
    throw Error('Reconcile the previous unexpired message before preparing another')
  if (kind !== 'restore' && j.mode !== 'funding') throw Error('Funding phase ended')
  const outstandingRows = outstanding(plan, j)
  if (kind === 'restore' && !outstandingRows.some((r) => r.position === address))
    throw Error('No confirmed withdrawal for this position')
  const selected = j.pricing?.rows
  if (!selected?.length) throw Error('Missing verified release prices')
  if (kind === 'pull' && !selected.some((r) => r.position === address))
    throw Error('Position was excluded from the current two-way route plan')
  if (kind === 'close' && selected.some((r) => !completed(j, 'pull', r.position)))
    throw Error('Close eligible empty accounts only after all planned pulls')
  if (kind === 'pull' && plan.orca.sideFeeSources.some((s) => !completed(j, 'claim', s.position)))
    throw Error('Claim the four side fee sources before withdrawing principal')
  if (kind !== 'close' && completed(j, kind, address)) throw Error('Step already finalized')
  if (kind === 'pull') {
    // Refresh the exact inverse against the current bank before touching this NFT.
    await simulate(ctx, await positionOperation(ctx, resolveRow(plan, address), 'restore', 0n, true), true)
  }
  const cap = kind === 'pull' ? selected.find((row) => row.position === address)?.returnCeiling : j.attempts.find(
    (a) => a.kind === 'pull' && a.subjects.includes(address) && a.state === 'confirmed',
  )?.returnCeiling
  const op =
    kind === 'close'
      ? await closeBatch()
      : await positionOperation(ctx, resolveRow(plan, address), kind, availableToro(j, b.toro), false, cap)
  if (kind === 'close' && op.subjects.some((s) => completed(j, 'close', s)))
    throw Error('Previously closed account recreated; review before proceeding')
  if (kind === 'claim') {
    const src = plan.orca.sideFeeSources.find((r) => r.position === address)
    if (!src) throw Error('Outside the four authorized fee sources')
    op.minToroDelta = BigInt(src.netToroAtoms)
  }
  if (kind === 'pull') await assertPullFunding(plan, j, address, op.minPayerDelta)
  const result = await simulate(ctx, op)
  if (fs.existsSync(out)) throw Error('Choose a new output path for this unsigned message')
  // Keep the loader blocked from this point until finalized state is reconciled.
  publishGate('pending', plan, j)
  if (kind === 'restore') j.mode = 'restoring'
  const h = hash(result.tx.messageBytes)
  j.attempts.push({
    kind,
    subjects: op.subjects,
    id: h,
    wireHash: h,
    expires: result.expires,
    preparedSlot: result.slot,
    state: 'pending',
    returnCeiling: op.returnCeiling,
    sideAccount: op.side?.toString(),
    toroAccount: op.toroAccount,
    minPayerDelta: op.minPayerDelta,
    minToroDelta: String(op.minToroDelta),
    preLiquidity: op.preLiquidity,
    postLiquidity: op.postLiquidity,
  })
  saveJournal(j)
  fs.writeFileSync(out, Buffer.from(result.tx.serializedTx), { flag: 'wx', mode: 0o600 })
  return {
    unsignedFile: path.resolve(out),
    messageSha256: h,
    requiredSigners: result.tx.signerPubkeys,
    expiresAtBlockHeight: result.expires,
    simulationSlot: result.slot,
    subjects: op.subjects,
  }
}
export function inspectSigned(a: Pick<Attempt, 'wireHash'>, raw: Buffer) {
  const decoded = inspectV1TransactionWire(raw)
  const msg = raw.subarray(0, decoded.messageBytesLen)
  if (hash(msg) !== a.wireHash || decoded.feePayer !== payerAddress || decoded.numRequiredSignatures < 1)
    throw Error('Signed bytes do not match the prepared message')
  let first = ''
  for (let i = 0; i < decoded.numRequiredSignatures; i++) {
    const key = decoded.staticAddresses[i]!,
      sig = raw.subarray(decoded.messageBytesLen + i * 64, decoded.messageBytesLen + (i + 1) * 64)
    if (![payerAddress, managerAddress].includes(key) || !verifyV1Signature(msg, sig, new PublicKey(key)))
      throw Error('Invalid detached signature')
    if (i === 0) first = bs58.encode(sig)
  }
  return { id: first, decoded }
}
async function importReceipt(j: Journal, a: Attempt, sig: string) {
  if (bs58.decode(sig).length !== 64) throw Error('Expected a transaction signature')
  if (a.signature && a.signature !== sig) throw Error('Prepared signature mismatch')
  const txn = await rpc('getTransaction', [
    sig,
    { encoding: 'base64', commitment: 'finalized', maxSupportedTransactionVersion: 1 },
  ])
  if (!txn) throw Error('Transaction has no finalized receipt yet')
  const { id, decoded } = inspectSigned(a, Buffer.from(txn.transaction[0], 'base64'))
  if (id !== sig) throw Error('Receipt signature mismatch')
  a.signature = id
  if (txn.meta?.err) {
    a.state = 'failed'
    a.slot = txn.slot
    saveJournal(j)
    return { failed: id, slot: txn.slot, error: txn.meta.err }
  }
  if (!txn.meta || txn.slot < a.preparedSlot) throw Error('Incomplete finalized metadata')
  const meta = txn.meta,
    mi = decoded.staticAddresses.indexOf(managerAddress),
    ti = decoded.staticAddresses.indexOf(sideCustodyAddress(j.sideTrimPercent).toString())
  if (!Array.isArray(meta.preTokenBalances) || !Array.isArray(meta.postTokenBalances))
    throw Error('Missing finalized token balance metadata')
  const token = (rows: any[], index: number) =>
    index < 0 ? 0n : BigInt(rows.find((r) => r.accountIndex === index)?.uiTokenAmount.amount ?? '0')
  const tokenDelta = (i: number) => token(meta.postTokenBalances, i) - token(meta.preTokenBalances, i)
  const si = a.sideAccount ? decoded.staticAddresses.indexOf(a.sideAccount) : -1
  if ((a.kind !== 'close' && ti < 0) || (a.sideAccount && si < 0))
    throw Error('Missing expected token address')
  const toroDelta = tokenDelta(ti),
    sideDelta = tokenDelta(si)
  const payerDelta = meta.postBalances[0] - meta.preBalances[0]
  if (
    payerDelta < a.minPayerDelta ||
    toroDelta < BigInt(a.minToroDelta) ||
    sideDelta < 0n ||
    meta.postBalances[0] < floor ||
    (mi >= 0 && meta.preBalances[mi] !== meta.postBalances[mi])
  )
    throw Error('Finalized wallet or token outcomes differ from bounds')
  const [live, post] = await Promise.all([
    balances(j.sideTrimPercent, txn.slot),
    conn.getMultipleAccountsInfo(
      a.subjects.map((x) => new PublicKey(x)),
      { commitment: 'finalized', minContextSlot: txn.slot },
    ),
  ])
  if (live.payer < floor || live.manager < floor)
    throw Error('Wallet below floor; manual reconciliation required')
  if (
    a.kind === 'close'
      ? post.some((x) => x !== null)
      : post.some((x) => !x || String(parsePosition(x.data).liquidity) !== a.postLiquidity)
  )
    throw Error('Finalized account state differs from expected outcome')
  a.toroDelta = String(toroDelta)
  a.sideDelta = String(sideDelta)
  a.debitLamports = -payerDelta
  a.slot = txn.slot
  a.state = 'confirmed'
  saveJournal(j)
  return {
    confirmed: id,
    slot: txn.slot,
    kind: a.kind,
    subjects: a.subjects,
    toroDelta: String(toroDelta),
    sideDelta: String(sideDelta),
    payerDelta,
  }
}
async function submitSigned(j: Journal, a: Attempt, filename: string) {
  const raw = fs.readFileSync(filename),
    { id, decoded } = inspectSigned(a, raw)
  if (a.signature && a.signature !== id) throw Error('Expected the original signed transaction')
  const landed = (await conn.getSignatureStatuses([id], { searchTransactionHistory: true })).value[0]
  if (landed)
    return landed.confirmationStatus === 'finalized'
      ? importReceipt(j, a, id)
      : { signature: id, state: landed.confirmationStatus }
  if ((await conn.getBlockHeight('finalized')) >= a.expires)
    throw Error('Message expired; run reconcile before re-preparing')
  const plan = readPlan(j.sideTrimPercent),
    ctx = await context(plan.sideTrimPercent)
  if (a.kind === 'close') {
    const allowed = new Set((await eligibleClosures()).map((x) => x.address))
    if (a.subjects.some((s) => !allowed.has(s)))
      throw Error('One or more closure accounts are no longer eligible')
  } else if (!ctx.rigs.has(a.subjects[0]!)) throw Error('Position no longer eligible')
  if (a.kind !== 'close' && (a.toroAccount ?? sideCustodyAddress().toString()) !== sideCustodyAddress(j.sideTrimPercent).toString())
    throw Error('Unexpected side position receipt account')
  const pre = await balances(plan.sideTrimPercent),
    credit = availableToro(j, pre.toro)
  const check = await simulateWire(
    raw,
    decoded.staticAddresses,
    {
      ...a,
      minToroDelta: BigInt(a.minToroDelta),
      side: a.sideAccount ? new PublicKey(a.sideAccount) : undefined,
      minSlot: pre.slot,
    },
    false,
    true,
  )
  if (a.kind === 'restore' && -check.toroDelta > credit)
    throw Error('Restoration exceeds credited principal and fees')
  if (a.kind === 'pull' && !a.returnCeiling) throw Error('Missing paired return limit')
  if (a.kind === 'pull')
    await simulate(
      ctx,
      await positionOperation(ctx, resolveRow(plan, a.subjects[0]!), 'restore', 0n, true, a.returnCeiling),
      true,
    )
  if (a.kind === 'pull') await assertPullFunding(plan, j, a.subjects[0]!, a.minPayerDelta)
  a.signature = id
  saveJournal(j) // Record the signature before the first broadcast or retry.
  const sent = await rpc('sendTransaction', [
    raw.toString('base64'),
    {
      encoding: 'base64',
      skipPreflight: false,
      preflightCommitment: 'confirmed',
      minContextSlot: check.slot,
      maxRetries: 2,
    },
  ])
  if (sent !== id) throw Error('Unexpected signature in RPC response; reconcile the original signature')
  return { submitted: id, status: 'pending finalized receipt' }
}
async function reconcile(j: Journal, a: Attempt, sig?: string) {
  const known = sig ?? a.signature
  if (known) {
    if (bs58.decode(known).length !== 64) throw Error('Expected a transaction signature')
    const status = (await conn.getSignatureStatuses([known], { searchTransactionHistory: true })).value[0]
    if (status?.confirmationStatus === 'finalized') return importReceipt(j, a, known)
    if (status) return { signature: known, state: status.confirmationStatus }
  }
  if ((await conn.getBlockHeight('finalized')) <= a.expires)
    throw Error('Await finality or provide the submitted signature')
  // A detached signature may have been sent before expiry and never locally recorded. Scan the
  // instruction's mandatory subject from the preparation slot through finalized blockhash expiration.
  const subject = new PublicKey(a.subjects[0]!)
  let before: string | undefined
  while (true) {
    const txs = await conn.getSignaturesForAddress(subject, { limit: 100, before }, 'finalized')
    for (const t of txs) {
      if (t.slot < a.preparedSlot) break
      const tx = await rpc('getTransaction', [
        t.signature,
        { encoding: 'base64', commitment: 'finalized', maxSupportedTransactionVersion: 1 },
      ])
      if (!tx) throw Error('Incomplete signature history; use an archival RPC')
      const raw = Buffer.from(tx.transaction[0], 'base64')
      if (raw[0] === 0x81) {
        const d = inspectV1TransactionWire(raw)
        if (hash(raw.subarray(0, d.messageBytesLen)) === a.wireHash) return importReceipt(j, a, t.signature)
      }
    }
    if (txs.length < 100 || txs.at(-1)!.slot < a.preparedSlot) break
    before = txs.at(-1)!.signature
  }
  if ((await conn.getFirstAvailableBlock()) > a.preparedSlot)
    throw Error('RPC history is pruned; cannot clear the checkpoint')
  a.state = 'expired'
  saveJournal(j)
  return { expired: a.id }
}
async function finish(plan: Plan, j: Journal, ctx: Context, phase: string) {
  if (j.attempts.some((a) => a.state === 'pending')) throw Error('A transaction is pending reconciliation')
  let b = await balances(plan.sideTrimPercent)
  const rest = outstanding(plan, j)
  if (b.payer < floor || b.manager < floor || availableToro(j, b.toro) < 0n)
    throw Error('A protected balance is below its baseline')
  const matched = await matchingPositions(plan, ctx, j, b.slot)
  if (matched.length !== plan.positions.length) throw Error('Finalized positions differ from the journal')
  if (phase === 'funded') {
    const t = await target(plan, b)
    if (j.mode !== 'funding' || t.deployed || b.payer < t.required)
      throw Error('Payer lacks full loader float or funding phase ended')
    // Each exact-output purchase is checked independently at the current bank. Summing
    // the on-chain price limits also protects the shared cash and fee inventory.
    let remainingToro = availableToro(j, b.toro)
    let remainingSol =
      b.payer - flagshipObligation() -
      Math.max(
        0,
        (await conn.getMinimumBalanceForRentExemption(plan.candidate.bytes + 45)) - b.program.lamports,
      ) -
      estimatedLoaderFee
    for (const row of rest) {
      const cap = j.attempts.find(
        (a) => a.kind === 'pull' && a.subjects.includes(row.position) && a.state === 'confirmed',
      )?.returnCeiling
      const op = await positionOperation(ctx, row, 'restore', remainingToro, false, cap)
      const result = await simulate(ctx, op)
      remainingToro += result.toroDelta
      remainingSol += op.minPayerDelta
      if (remainingToro < 0n || remainingSol < floor)
        throw Error('Insufficient aggregate restore budget at current bounds')
    }
    const latest = await balances(plan.sideTrimPercent),
      refreshed = await target(plan, latest)
    if (
      refreshed.deployed ||
      latest.payer < refreshed.required ||
      latest.manager < floor ||
      remainingSol + latest.payer - b.payer < floor ||
      remainingToro + availableToro(j, latest.toro) - availableToro(j, b.toro) < 0n
    )
      throw Error('Funding or restore headroom changed during the final quotes')
    b = latest
  } else {
    if (rest.length) throw Error('Unrestored principal')
    j.mode = 'restored'
    saveJournal(j)
  }
  publishGate(phase as 'funded' | 'restored', plan, j)
  return {
    phase,
    withdrawalsOutstanding: rest.length,
    slot: b.slot,
    payerLamports: b.payer,
    managerLamports: b.manager,
  }
}
function publicError(e: unknown) {
  return String(e).replace(/https?:\/\/\S+/g, '[endpoint]')
}
export function readSubset(plan: Plan, data: any): Set<string> {
  const ids = Array.isArray(data)
    ? data
    : data?.frozenPositionPlan?.sha256 === planHash && Array.isArray(data?.currentRouteAudit?.rows)
      ? data.currentRouteAudit.rows
          .filter(
            (r: any) =>
              !r.error &&
              Number.isSafeInteger(r.slot) &&
              Number.isSafeInteger(r.minimumPullPayerDelta) &&
              Number.isSafeInteger(r.worstRestorePayerDelta),
          )
          .map((r: any) => r.position)
      : null
  if (!ids?.length)
    throw Error('Expected a nonempty list of position addresses or a checked Venue preflight receipt')
  return new Set<string>(ids.map((id: string) => resolveRow(plan, id).position))
}
async function main() {
  const argv = Bun.argv.slice(2)
  const [cmd = 'status', action, address, out] = argv
  const deepTrim = argv.includes('--deep-side-trim')
  const loadPlan = () => {
    const journal = readJournal()
    if (deepTrim && journal && journal.sideTrimPercent !== 90)
      throw Error('Existing Venue journal already fixes the withdrawal amounts')
    return readPlan(journal?.sideTrimPercent ?? (deepTrim ? 90 : undefined))
  }
  let plan = loadPlan()
  const subsetAt = argv.indexOf('--subset')
  let subset: Set<string> | undefined
  if (subsetAt >= 0) {
    const data = JSON.parse(fs.readFileSync(argv[subsetAt + 1]!, 'utf8'))
    subset = readSubset(plan, data)
  }
  if (['status', 'audit', 'preview'].includes(cmd)) {
    const ctx = await context(plan.sideTrimPercent),
      j = readJournal()
    if (cmd === 'audit') return pairCheck(plan, ctx, j ?? undefined, subset)
    if (cmd === 'status') return status(plan, ctx, j)
    if (!['restore', 'pull', 'close', 'claim'].includes(action!))
      throw Error('Select claim, pull, close or restore')
    const op =
      action === 'close'
        ? await closeBatch(address === 'batch' || !address ? 0 : Number(address))
        : await positionOperation(ctx, resolveRow(plan, address!), action as Exclude<Kind, 'close'>, 0n, true)
    if (action === 'claim') {
      const f = plan.orca.sideFeeSources.find((v) => v.position === address)
      if (!f) throw Error('Fee claim outside frozen sources')
      op.minToroDelta = BigInt(f.netToroAtoms)
    }
    const r = await simulate(ctx, op, true)
    return {
      kind: action,
      subjects: op.subjects,
      simulationSlot: r.slot,
      expectedLiquidity: op.postLiquidity,
      payerDelta: r.payerDelta,
      toroDelta: String(r.toroDelta),
      canonicalReturnEstimate: op.canonicalReturnEstimate ?? false,
      payerMeetsFloor: r.payerAfter >= floor,
    }
  }
  if (!['prepare', 'submit', 'reconcile', 'funded', 'restored'].includes(cmd))
    throw Error('Expected status, audit, preview, prepare, submit, reconcile, funded or restored')
  const release = takeWriterLock()
  try {
    plan = loadPlan()
    if (cmd === 'prepare') {
      if (!['claim', 'pull', 'close', 'restore'].includes(action!) || !out)
        throw Error('prepare <claim|pull|close|restore> <position|batch> <unsigned-output>')
      return await prepare(plan, await context(plan.sideTrimPercent), action as Kind, address!, out, subset)
    }
    const j = readJournal()
    if (!j) throw Error('No release position journal')
    if (cmd === 'submit' || cmd === 'reconcile') {
      const a = j.attempts.find((x) => x.state === 'pending')
      if (!a) throw Error('No pending transaction')
      if (cmd === 'submit') {
        if (action !== '--broadcast-signed' || !address)
          throw Error('submit --broadcast-signed <externally-signed-wire-file>')
        return await submitSigned(j, a, address)
      }
      return await reconcile(j, a, action)
    }
    return await finish(plan, j, await context(plan.sideTrimPercent), cmd)
  } finally {
    release()
  }
}
if (import.meta.main)
  main()
    .then((x) => console.log(JSON.stringify(x, null, 2)))
    .catch((e) => {
      console.error(publicError(e))
      process.exitCode = 1
    })

