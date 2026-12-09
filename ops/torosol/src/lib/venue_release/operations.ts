import { Connection, PublicKey, SystemProgram, type AccountInfo, type TransactionInstruction } from '@solana/web3.js'
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  unpackAccount,
} from '@solana/spl-token'
import {
  JUPITER_URL,
  JUPITER_API_KEY,
  RPC_URL,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  ORCA_WHIRLPOOL_PROGRAM,
  ATA_PROGRAM,
  WSOL_MINT,
  loadDeployment,
} from '../../config'
import {
  parsePosition,
  parseWhirlpool,
  computeAmountsForLiquidity,
  derivePositionPda,
  deriveAta,
  deriveTickArrayPda,
  getStartTickIndex,
  ixCollectFeesV2,
  ixDecreaseLiquidityV2,
  ixIncreaseLiquidityV2,
} from '../../whirlpool'
import { discoverProtocolSnapshot } from '../underlying_safety'
import {
  fetchJupSwapIxs,
  discoverEligibleOrcaRigs,
  buildForbiddenAccountSets,
  FLAGSHIP_POOL_STR,
  KEEPER_USDC_POOL_STR,
  assertNoForbiddenAccounts,
} from '../../60_orca_v22_buffer_borrow'
import { buildV1Transaction } from '../../lib_v1_atomic_claim'
import { managerAddress, payerAddress, floor, type Row, type Kind, type Intent } from './journal'
import emptyAccounts from './empty_accounts.json'
import { sideCustodyAddress as deepCustody, sideCustodyBalance, sideCustodySize, prepareSideCustody } from './side_custody'

export const conn = new Connection(RPC_URL, 'finalized')
export const payer = new PublicKey(payerAddress),
  manager = new PublicKey(managerAddress)
const dep = loadDeployment()
if (!dep) throw Error('Deployment registry missing')
const toro = new PublicKey(dep.mint)
export const toroAta = deriveAta(manager, toro, TOKEN_2022_PROGRAM)
export function sideCustodyAddress(sideTrimPercent?: 90) { return sideTrimPercent === 90 ? deepCustody : toroAta }
export function sideCustodyAmount(info: AccountInfo<Buffer> | null, sideTrimPercent?: 90): bigint {
  if (sideTrimPercent === 90) return sideCustodyBalance(info, toro) ?? 0n
  if (!info) throw Error('Missing canonical toroSOL account')
  const account = unpackAccount(toroAta, info, TOKEN_2022_PROGRAM)
  if (!account.mint.equals(toro) || !account.owner.equals(manager) || !account.isInitialized || account.isFrozen)
    throw Error('Changed canonical toroSOL account')
  return account.amount
}
export async function sideCustodySetupRent(sideTrimPercent?: 90): Promise<number> {
  if (sideTrimPercent !== 90) return 0
  const [info, rent] = await Promise.all([conn.getAccountInfo(deepCustody, 'finalized'), conn.getMinimumBalanceForRentExemption(sideCustodySize)])
  return prepareSideCustody(info, toro, rent).rent
}
const managerWsol = deriveAta(manager, WSOL_MINT, TOKEN_PROGRAM)
const payerWsol = deriveAta(payer, WSOL_MINT, TOKEN_PROGRAM)
const jupiterProgram = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'
const swapPrograms = new Set([
  jupiterProgram,
  ATA_PROGRAM.toString(),
  TOKEN_PROGRAM.toString(),
  SystemProgram.programId.toString(),
])
export async function rpc(method: string, params: unknown[]) {
  for (let i = 0; i < 3; i++) {
    try {
      const response = await fetch(RPC_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(20000),
      })
      if (!response.ok) throw Error('RPC HTTP ' + response.status)
      const { result, error } = await response.json()
      if (error)
        throw Error(
          'RPC ' +
            method +
            ' failed (' +
            error.code +
            '): ' +
            String(error.message)
              .replace(/https?:\/\/\S+/g, '[endpoint]')
              .slice(0, 180),
        )
      return result
    } catch (e) {
      if (i === 2) throw e
      await Bun.sleep(500 * (i + 1))
    }
  }
}
export async function context(sideTrimPercent?: 90) {
  if ((await conn.getGenesisHash()) !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')
    throw Error('Expected mainnet genesis')
  const snap = await discoverProtocolSnapshot(conn)
  const pools = new Set(
    [
      FLAGSHIP_POOL_STR,
      KEEPER_USDC_POOL_STR,
      dep!.whirlpool,
      ...[...snap.managedPairByAssetMint.values()].map((p) => p.whirlpool.toString()),
    ].filter(Boolean) as string[],
  )
  const mints = new Set([dep!.mint, ...snap.launchedLstByMint.keys(), ...snap.wrapVaultByWrappedMint.keys()])
  // The discovery helper uses these prices only for its unused USD sorting fields.
  const rigs = await discoverEligibleOrcaRigs({
    conn,
    managerPk: manager,
    toroMintStr: toro.toString(),
    protectedPools: pools,
    protectedMints: mints,
    navSol: 0,
    solUsd: 0,
  })
  const { forbiddenLpAccounts } = buildForbiddenAccountSets({
    protectedPools: pools,
    canonicalWsolAta331: managerWsol,
    dep: dep!,
  })
  return { sideTrimPercent, rigs: new Map(rigs.map((r) => [r.position.toString(), r])), pools, forbiddenLpAccounts }
}
export type Context = Awaited<ReturnType<typeof context>>
// Jupiter quotes and swap instructions share one per-process request budget.
let nextRequest = 0
async function pacedRequest(url: string, init: RequestInit): Promise<Response> {
  const delay = Math.max(0, nextRequest - Date.now())
  if (delay > 30000) throw Error('Jupiter rate window exceeds this bounded pass')
  if (delay) await Bun.sleep(delay)
  nextRequest = Date.now() + 1200
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) })
  if (response.status === 429) {
    const h = response.headers.get('retry-after')
    const ms = h && /^\d+(\.\d+)?$/.test(h) ? Number(h) * 1000 : h ? Date.parse(h) - Date.now() : 5000
    nextRequest = Math.max(nextRequest, Date.now() + (Number.isFinite(ms) ? Math.max(1500, ms) : 5000))
  }
  return response
}
async function quote(
  input: PublicKey,
  output: PublicKey,
  amount: bigint,
  mode: 'ExactIn' | 'ExactOut',
  ctx: Context,
) {
  const params = new URLSearchParams({
    inputMint: input.toString(),
    outputMint: output.toString(),
    amount: String(amount),
    swapMode: mode,
    slippageBps: '50',
    maxAccounts: '24',
  })
  const endpoint = JUPITER_URL.replace(/\/+$/, '').replace(/\/swap\/v1$/, '') + '/swap/v1/quote?' + params
  for (let i = 0; i < 2; i++) {
    const r = await pacedRequest(endpoint, {
      headers: JUPITER_API_KEY ? { 'x-api-key': JUPITER_API_KEY } : {},
      signal: AbortSignal.timeout(12000),
    })
    if (r.status === 429 && i < 1) {
      await Bun.sleep(750 * (i + 1))
      continue
    }
    if (!r.ok) throw Error('Quote HTTP ' + r.status)
    const q = await r.json()
    if (
      q.inputMint !== input.toString() ||
      q.outputMint !== output.toString() ||
      q.swapMode !== mode ||
      Number(q.slippageBps) !== 50 ||
      BigInt(mode === 'ExactIn' ? q.inAmount : q.outAmount) !== amount ||
      !q.routePlan?.length ||
      q.routePlan.some((s: any) => ctx.pools.has(s.swapInfo.ammKey)) ||
      !Number.isFinite(Number(q.priceImpactPct)) ||
      Math.abs(Number(q.priceImpactPct)) > 0.015 ||
      BigInt(q.otherAmountThreshold) <= 0n
    )
      throw Error('Ineligible swap quote')
    return q
  }
  throw Error('Quote throttled')
}
export async function eligibleClosures() {
  const result = await rpc('getMultipleAccounts', [
    emptyAccounts.map((a) => a.address),
    { encoding: 'jsonParsed', commitment: 'finalized' },
  ])
  return emptyAccounts.flatMap((a, i) => {
    const acc = result.value[i],
      info = acc?.data?.parsed?.info
    if (
      !acc ||
      !info ||
      acc.owner !== a.program ||
      !deriveAta(payer, new PublicKey(a.mint), new PublicKey(a.program)).equals(new PublicKey(a.address))
    )
      return []
    if (
      info.owner !== payerAddress ||
      info.mint !== a.mint ||
      info.tokenAmount.amount !== '0' ||
      info.isNative ||
      info.state !== 'initialized' ||
      info.delegate ||
      (info.closeAuthority && info.closeAuthority !== payerAddress)
    )
      return []
    if (
      (info.extensions ?? []).some(
        (e: any) =>
          e.extension !== 'immutableOwner' &&
          !(e.extension === 'transferFeeAmount' && e.state?.withheldAmount === '0'),
      )
    )
      return []
    return [{ ...a, lamports: acc.lamports as number }]
  })
}
interface CheckedQuotes {
  sell: any
  buy: any
  at: number
}
export interface Operation extends Intent {
  toroAccount?: string
  canonicalReturnEstimate?: boolean
  custodySetupRent?: number
  checkedQuotes?: CheckedQuotes
  instructions: TransactionInstruction[]
  side?: PublicKey
  minPayerDelta: number
  minToroDelta: bigint
  returnCeiling?: string
  minSlot?: number
}
export async function closeBatch(batch = 0): Promise<Operation> {
  if (!Number.isInteger(batch) || batch < 0) throw Error('Expected a nonnegative closure batch number')
  const rows = (await eligibleClosures()).slice(batch * 7, batch * 7 + 7)
  if (!rows.length) throw Error('No eligible closures')
  return {
    kind: 'close',
    subjects: rows.map((a) => a.address),
    minPayerDelta: rows.reduce((n, a) => n + a.lamports, 0) - 5000,
    minToroDelta: 0n,
    instructions: rows.map((a) =>
      createCloseAccountInstruction(new PublicKey(a.address), payer, payer, [], new PublicKey(a.program)),
    ),
  }
}
export async function positionOperation(
  ctx: Context,
  row: Row,
  kind: Exclude<Kind, 'close'>,
  credit: bigint,
  preview = false,
  lockedReturnCeiling?: string,
  previous?: CheckedQuotes,
): Promise<Operation> {
  const rig = ctx.rigs.get(row.position)
  if (!rig || !derivePositionPda(rig.positionMint).equals(rig.position))
    throw Error('Position no longer eligible ' + row.position)
  const {
    position: pos,
    whirlpool,
    positionMint,
    positionTokenAccount,
    wp,
    toroIsA: a,
    nonToroMint: sideMint,
  } = rig
  const delta = BigInt(row.withdrawAndReturnLiquidity),
    original = BigInt(row.originalLiquidity)
  const pre = await conn.getMultipleAccountsInfoAndContext(
    [pos, whirlpool, positionTokenAccount, positionMint, sideMint, payerWsol],
    { commitment: 'finalized' },
  )
  const [p, w, nft, mint, side, wsol] = pre.value
  if (
    !p?.owner.equals(ORCA_WHIRLPOOL_PROGRAM) ||
    !w?.owner.equals(ORCA_WHIRLPOOL_PROGRAM) ||
    !side?.owner.equals(TOKEN_PROGRAM) ||
    !nft ||
    !mint ||
    !mint.owner.equals(nft.owner) ||
    !positionTokenAccount.equals(deriveAta(manager, positionMint, mint.owner)) ||
    !nft.data.subarray(0, 32).equals(positionMint.toBuffer()) ||
    !nft.data.subarray(32, 64).equals(manager.toBuffer()) ||
    nft.data.readBigUInt64LE(64) !== 1n
  )
    throw Error('Changed ownership')
  const position = parsePosition(p.data)
  if (!position.whirlpool.equals(whirlpool) || !position.positionMint.equals(positionMint))
    throw Error('Changed position identity')
  const expected = kind === 'restore' && !preview ? original - delta : original
  if (position.liquidity !== expected) throw Error('Unexpected pre-operation liquidity ' + row.position)
  if (kind !== 'claim' && wsol) throw Error('Existing payer WSOL account would be closed by the swap')
  const sideOwner = kind === 'pull' ? payer : manager,
    sideAta = deriveAta(sideOwner, sideMint, TOKEN_PROGRAM)
  const latest = parseWhirlpool(w.data)
  const amounts = computeAmountsForLiquidity(
    latest.sqrtPrice,
    position.tickLowerIndex,
    position.tickUpperIndex,
    delta,
  )
  const leg = a ? amounts.reqB : amounts.reqA,
    st = a ? amounts.reqA : amounts.reqB,
    restore = kind === 'restore'
  let toroAccount = sideCustodyAddress(ctx.sideTrimPercent)
  let custodySetupRent = 0
  let canonicalReturnEstimate = false
  let custodyInstructions: TransactionInstruction[] = []
  if (ctx.sideTrimPercent === 90) {
    const [info, rent] = await Promise.all([
      conn.getAccountInfo(deepCustody, { commitment: 'finalized', minContextSlot: pre.context.slot }),
      conn.getMinimumBalanceForRentExemption(sideCustodySize),
    ])
    const custody = prepareSideCustody(info, toro, rent)
    if (kind === 'restore' && preview && (custody.balance === null || custody.balance < st * 2n + 12n)) {
      // Pre-pull previews need an inventory source. The dedicated account is mandatory once signing.
      toroAccount = toroAta
      canonicalReturnEstimate = true
    } else if (kind === 'restore') {
      if (custody.balance === null || credit < 0n || (!preview && credit > custody.balance))
        throw Error('Dedicated custody unavailable or credit exceeds its balance')
    } else {
      custodySetupRent = custody.rent
      custodyInstructions = custody.instructions
    }
  }
  const custodyFields = ctx.sideTrimPercent === 90 ? { toroAccount: toroAccount.toString(), custodySetupRent, canonicalReturnEstimate } : {}
  const args = {
    whirlpool,
    positionAuthority: manager,
    position: pos,
    positionTokenAccount,
    tokenMintA: wp.tokenMintA,
    tokenMintB: wp.tokenMintB,
    tokenOwnerAccountA: a ? toroAccount : sideAta,
    tokenOwnerAccountB: a ? sideAta : toroAccount,
    tokenProgramA: a ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM,
    tokenProgramB: a ? TOKEN_PROGRAM : TOKEN_2022_PROGRAM,
    tokenVaultA: wp.tokenVaultA,
    tokenVaultB: wp.tokenVaultB,
  }
  if (kind === 'claim')
    return {
      kind,
      subjects: [row.position],
      ...custodyFields,
      instructions: [...custodyInstructions, ixCollectFeesV2(args)],
      side: sideAta,
      preLiquidity: String(expected),
      postLiquidity: String(expected),
      minPayerDelta: -10000 - custodySetupRent,
      minToroDelta: 0n,
      minSlot: pre.context.slot,
    }
  const amount = restore ? (leg * 10010n) / 10000n + 2n : leg - 1n
  if (amount <= 0n) throw Error('No swappable side for frozen withdrawal')
  // Receipt prices are dated. Requote both directions and preserve the session's
  // documented maximum two-way spread when freezing an individual pull.
  const sellAmount = leg - 1n,
    buyAmount = (leg * 10010n) / 10000n + 2n
  const reusable =
    previous &&
    Date.now() - previous.at <= 15000 &&
    previous.sell.inputMint === sideMint.toString() &&
    BigInt(previous.sell.inAmount) === sellAmount &&
    BigInt(previous.buy.outAmount) === buyAmount
  const checkedQuotes = reusable
    ? previous
    : {
        sell: await quote(sideMint, WSOL_MINT, sellAmount, 'ExactIn', ctx),
        buy: await quote(WSOL_MINT, sideMint, buyAmount, 'ExactOut', ctx),
        at: Date.now(),
      }
  const { sell, buy } = checkedQuotes
  const freshCeiling = (BigInt(sell.otherAmountThreshold) * 106n) / 100n + 20000n
  const returnCeiling = lockedReturnCeiling && BigInt(lockedReturnCeiling) < freshCeiling
    ? BigInt(lockedReturnCeiling) : freshCeiling
  if (BigInt(buy.otherAmountThreshold) > returnCeiling)
    throw Error('Fresh paired route exceeds the 6% plus 20,000 lamport spread bound')
  if (lockedReturnCeiling && BigInt(buy.otherAmountThreshold) > BigInt(lockedReturnCeiling))
    throw Error('Return route exceeds the journaled maximum for this withdrawal')
  const q = restore ? buy : sell
  const bound = BigInt(q.otherAmountThreshold)
  const swap = await fetchJupSwapIxs({
    quoteResponse: q,
    request: pacedRequest,
    userPublicKey: payer,
    wrapAndUnwrapSol: true,
    ...(restore ? { destinationTokenAccount: sideAta } : {}),
  })
  if (
    !swap.ixs.some((i) => i.programId.toString() === jupiterProgram) ||
    swap.ixs.some(
      (i) =>
        !swapPrograms.has(i.programId.toString()) ||
        i.keys.some((k) => k.isSigner && !k.pubkey.equals(payer)),
    )
  )
    throw Error('Unexpected swap instruction or signer')
  const liquidity = {
    ...args,
    tickArrayLower: deriveTickArrayPda(
      whirlpool,
      getStartTickIndex(position.tickLowerIndex, latest.tickSpacing),
    ),
    tickArrayUpper: deriveTickArrayPda(
      whirlpool,
      getStartTickIndex(position.tickUpperIndex, latest.tickSpacing),
    ),
    liquidityAmount: delta,
  }
  const toroLimit = restore && !preview && credit < st * 2n + 12n ? credit : st * 2n + 12n
  if (toroLimit < 0n) throw Error('Insufficient credited toroSOL')
  const lp = restore
    ? ixIncreaseLiquidityV2({
        ...liquidity,
        tokenMaxA: a ? toroLimit : amount,
        tokenMaxB: a ? amount : toroLimit,
      })
    : ixDecreaseLiquidityV2({ ...liquidity, tokenMinA: a ? 0n : amount, tokenMinB: a ? amount : 0n })
  const ixs = [
    ...custodyInstructions,
    createAssociatedTokenAccountIdempotentInstruction(payer, sideAta, sideOwner, sideMint, TOKEN_PROGRAM),
    ...(restore ? [...swap.ixs, lp] : [lp, ...swap.ixs]),
  ]
  const ataProgramId = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
  const ataTargets = new Map<string, PublicKey>()
  for (const ix of ixs) {
    if (ix.programId.toString() === ataProgramId && ix.keys.length >= 4 && !ix.keys[3]!.pubkey.equals(WSOL_MINT)) {
      ataTargets.set(ix.keys[1]!.pubkey.toString(), ix.keys[1]!.pubkey)
    }
  }
  const ataKeys = [...ataTargets.values()]
  const [ataInfos, splAtaRent] = await Promise.all([
    ataKeys.length ? conn.getMultipleAccountsInfo(ataKeys, 'finalized') : Promise.resolve([]),
    conn.getMinimumBalanceForRentExemption(165),
  ])
  const setupRent = ataInfos.reduce((sum, info) => sum + (info ? 0 : splAtaRent), 0)
  return {
    kind,
    subjects: [row.position],
    ...custodyFields,
    instructions: ixs,
    side: sideAta,
    preLiquidity: String(expected),
    postLiquidity: String(expected + (restore ? delta : -delta)),
    returnCeiling: String(returnCeiling),
    checkedQuotes,
    minPayerDelta: Number(restore ? -bound : bound) - 11000 - setupRent - custodySetupRent,
    minToroDelta: restore ? -toroLimit : 0n,
    minSlot: pre.context.slot,
  }
}
export const amountOf = (acc: any): bigint =>
  acc ? Buffer.from(acc.data[0], 'base64').readBigUInt64LE(64) : 0n
export async function simulate(ctx: Context, op: Operation, preview = false) {
  if (ctx.sideTrimPercent === 90 && op.kind !== 'close' && op.toroAccount !== deepCustody.toString() &&
      !(preview && op.kind === 'restore' && op.canonicalReturnEstimate && op.toroAccount === toroAta.toString()))
    throw Error('Unexpected token destination for deep side operation')
  assertNoForbiddenAccounts(op.instructions, ctx.forbiddenLpAccounts, managerWsol, 'Venue release')
  const block = await conn.getLatestBlockhash('finalized')
  const tx = buildV1Transaction({
    feePayer: payer,
    recentBlockhash: block.blockhash,
    instructions: op.instructions,
    config: {
      computeUnitLimit: 650000,
      priorityFeeLamports: op.kind === 'pull' || op.kind === 'restore' ? 1000n : 0n,
    },
  })
  if (
    tx.staticAddresses.length > 64 ||
    tx.serializedTx.length > 4096 ||
    tx.signerPubkeys.some((s) => ![payerAddress, managerAddress].includes(s))
  )
    throw Error('Unexpected v1 envelope')
  return {
    tx,
    expires: block.lastValidBlockHeight,
    ...(await simulateWire(tx.serializedTx, tx.staticAddresses, op, preview, false)),
  }
}
export async function simulateWire(
  wire: Uint8Array,
  staticAddresses: string[],
  op: Omit<Operation, 'instructions'>,
  preview: boolean,
  verifySignatures: boolean,
) {
  const tokenKey = op.toroAccount ?? toroAta.toString()
  const dedicated = tokenKey === deepCustody.toString()
  if ((!dedicated && tokenKey !== toroAta.toString()) || (op.kind === 'close' && dedicated) ||
      (op.canonicalReturnEstimate && (!preview || verifySignatures || op.kind !== 'restore' || dedicated)))
    throw Error('Invalid custody account or use of preview-only source')
  if (op.kind !== 'close' && !staticAddresses.includes(tokenKey)) throw Error('Custody account missing from wire')
  // Account postimages cover the wallets, both tokens and all affected positions or closures.
  const addresses = [
    payerAddress,
    managerAddress,
    tokenKey,
    ...op.subjects,
    ...(op.side ? [op.side.toString()] : []),
  ]
  const pre = await rpc('getMultipleAccounts', [
    addresses,
    { encoding: 'base64', commitment: 'finalized', minContextSlot: op.minSlot },
  ])
  const close = op.kind === 'close'
  if (close && [managerAddress, toroAta.toString()].some((a) => staticAddresses.includes(a)))
    throw Error('Unexpected wallet account in closure')
  const inspectAddresses = close ? [payerAddress, ...op.subjects] : addresses
  const r = await rpc('simulateTransaction', [
    Buffer.from(wire).toString('base64'),
    {
      sigVerify: verifySignatures,
      commitment: 'finalized',
      minContextSlot: pre.context.slot,
      encoding: 'base64',
      accounts: { encoding: 'base64', addresses: inspectAddresses },
    },
  ])
  if (r.value.err) throw Error('Simulation rejected ' + JSON.stringify(r.value.err))
  const observed = r.value.accounts
  const after = close && observed ? [observed[0], pre.value[1], pre.value[2], ...observed.slice(1)] : observed
  if (!after || !after[0] || !after[1] || !after[2] || (!dedicated && !pre.value[2]))
    throw Error('Missing simulation accounts')
  const info = (raw: any): AccountInfo<Buffer> | null => raw ? { ...raw, owner: new PublicKey(raw.owner), data: Buffer.from(raw.data[0], 'base64') } : null
  const startingToro = sideCustodyAmount(info(pre.value[2]), dedicated ? 90 : undefined)
  const endingToro = dedicated ? sideCustodyBalance(info(after[2]), toro) : sideCustodyAmount(info(after[2]))
  if (endingToro === null) throw Error('Dedicated custody missing after simulation')
  const delta = after[0].lamports - pre.value[0].lamports,
    toroDelta = endingToro - startingToro
  if (
    delta < op.minPayerDelta ||
    toroDelta < op.minToroDelta ||
    after[1].lamports !== pre.value[1].lamports ||
    (op.side && amountOf(after.at(-1)) < amountOf(pre.value.at(-1)))
  )
    throw Error(
      'Wallet or token postcondition failed ' +
        JSON.stringify({
          payerDelta: delta,
          minPayerDelta: op.minPayerDelta,
          toroDelta: String(toroDelta),
          minToroDelta: String(op.minToroDelta),
          managerDelta: after[1].lamports - pre.value[1].lamports,
          sideDelta: op.side ? String(amountOf(after.at(-1)) - amountOf(pre.value.at(-1))) : null,
        }),
    )
  if (!preview && [pre.value[0], pre.value[1], after[0], after[1]].some((a) => a.lamports < floor))
    throw Error('Wallet floor')
  if (op.kind === 'close') {
    const closed = (a: any) =>
      a === null || (a.lamports === 0 && a.owner === SystemProgram.programId.toString() && a.data?.[0] === '')
    if (after.slice(3).some((a: any) => !closed(a))) throw Error('Account survived closure')
  } else {
    const l = (a: any) => String(parsePosition(Buffer.from(a.data[0], 'base64')).liquidity)
    if (!pre.value[3] || !after[3] || l(pre.value[3]) !== op.preLiquidity || l(after[3]) !== op.postLiquidity)
      throw Error('Liquidity postcondition failed')
  }
  return {
    slot: r.context.slot,
    toroDelta,
    startingToro,
    custodySetupRent: op.custodySetupRent ?? 0,
    canonicalReturnEstimate: !!op.canonicalReturnEstimate,
    toroAccount: tokenKey,
    payerDelta: delta,
    payerAfter: after[0].lamports,
  }
}

