// Dedicated, zero-opening-balance token accounts isolate the operator's LP proceeds.
// A transaction with any unspent T22 amount fails atomically at CloseAccount.
import { PublicKey, SystemProgram, type TransactionInstruction } from '@solana/web3.js'
import {
  createApproveInstruction,
  createCloseAccountInstruction,
  createInitializeAccount3Instruction,
  getAccountLenForMint,
  getEpochFee,
  getTransferFeeConfig,
  unpackMint,
} from '@solana/spl-token'
import {
  ORCA_WHIRLPOOL_PROGRAM,
  SANCTUM_STAKE_POOL_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from '../../config'
import {
  ixDepositSol,
  ixWithdrawSol,
  ixWithdrawWithheldFromAccounts,
  parseStakePoolData,
  reserveRentFloor,
} from '../../sanctum'
import {
  deriveTickArrayPda,
  getStartTickIndex,
  ixDecreaseLiquidityV2,
  ixIncreaseLiquidityV2,
  parsePosition,
  parseWhirlpool,
} from '../../whirlpool'
import { buildV1Transaction } from '../../lib_v1_atomic_claim'
import { finalizedFlagship, flagship, type FrozenFlagship } from './flagship_standby'
import { conn, manager, payer, rpc, toroAta } from './operations'
import { floor, hash, readJournal, sideReturnBudget } from './journal'
import { ceil, grossReceipt, positionAmounts, restoreBudget, tickSqrt, unit } from './flagship_math'

const key = (s: string) => new PublicKey(s)
const pool = key(flagship.pool), position = key(flagship.position), nftAccount = key(flagship.nftAccount)
const mint = key('Gmd2K22WVRjhMH7eFfAWNa2y782zKSgHcgd8Gd457Mzt'),
  stakePool = key('3X1zrKG6mkWPrbKNuBckNEwUKeQkEB3FEcbSAUdzzAfp'),
  reserve = key('FewUSFpSCUorumAgnUjTTSG1zaQXTnKwNQjFo2fSRhuS'),
  feeAccount = key('DruV37zLUcsTdDmPzMWZSw2jXKBrogcTo9BYCc2TQgLj')
const reserveCushion = Number(process.env.RESERVE_CUSHION_SOL ?? '0.005')
if (!Number.isFinite(reserveCushion) || reserveCushion < 0) throw Error('Invalid keeper reserve cushion')
const fee = 11_000n // 2 signatures and 1,000 lamports fixed native-v1 priority fee.
export type Kind = 'pull' | 'restore'
export const toSafe = (n: bigint) => {
  const x = Number(n)
  if (!Number.isSafeInteger(x)) throw Error('Lamports outside safe integer range')
  return x
}
export async function observe() {
  return { ...flagship, ...await finalizedFlagship(conn), requestId: 'preview' }
}
export async function environment(f: FrozenFlagship, delta: bigint, kind: Kind) {
  const live = await finalizedFlagship(conn, f.slot)
  if (
    live.tickLowerIndex !== f.tickLowerIndex || live.tickUpperIndex !== f.tickUpperIndex ||
    BigInt(live.liquidity) !== BigInt(f.liquidity) - (kind === 'restore' ? delta : 0n)
  ) {
    throw Error('Finalized NFT tick or exact liquidity changed')
  }
  if (delta <= 0n || delta > BigInt(f.liquidity) * 9500n / 10000n) throw Error('Flagship fraction exceeds 95%')
  const seed = 'venue-' + hash(f.requestId).slice(0, 23)
  const [wsol, toro] = await Promise.all(
    [TOKEN_PROGRAM, TOKEN_2022_PROGRAM].map((program) => PublicKey.createWithSeed(payer, seed, program)),
  )
  const [accounts, epoch] = await Promise.all([
    conn.getMultipleAccountsInfoAndContext([pool, stakePool, reserve, mint, wsol, toro], {
      commitment: 'finalized',
      minContextSlot: live.slot,
    }),
    conn.getEpochInfo('finalized'),
  ])
  const [wp, sp, res, mi, w, t] = accounts.value
  if (w || t) throw Error('Dedicated custody already exists')
  if (
    !wp?.owner.equals(ORCA_WHIRLPOOL_PROGRAM) || !sp?.owner.equals(SANCTUM_STAKE_POOL_PROGRAM) || !mi || !res
  ) throw Error('Unexpected account owner')
  const whirl = parseWhirlpool(wp.data), stake = parseStakePoolData(sp.data)
  if (
    !whirl.tokenMintA.equals(WSOL_MINT) || !whirl.tokenMintB.equals(mint) || !stake.manager.equals(manager) ||
    !stake.managerFeeAccount.equals(feeAccount) || !stake.reserveStake.equals(reserve) ||
    !stake.poolMint.equals(mint) ||
    stake.solDepositFee.numerator !== 0n || stake.poolTokenSupply <= 0n ||
    stake.lastUpdateEpoch !== BigInt(epoch.epoch)
  ) {
    throw Error('Unsupported stake-pool identity, epoch update or SOL deposit terms')
  }
  const parsed = unpackMint(mint, mi, TOKEN_2022_PROGRAM), tf = getTransferFeeConfig(parsed)
  if (parsed.decimals !== 9 || !tf?.withdrawWithheldAuthority.equals(manager)) {
    throw Error('Invalid toro mint fee authority')
  }
  const transfer = getEpochFee(tf, BigInt(epoch.epoch)), span = getAccountLenForMint(parsed)
  if (epoch.slotsInEpoch - epoch.slotIndex < 1000) throw Error('Too close to next fee epoch for release')
  const [wRent, tRent, reserveRent] = await Promise.all(
    [165, span, res.data.length].map((n) => conn.getMinimumBalanceForRentExemption(n)),
  )
  const lo = tickSqrt(f.tickLowerIndex), hi = tickSqrt(f.tickUpperIndex)
  const args = {
    whirlpool: pool,
    tokenProgramA: TOKEN_PROGRAM,
    tokenProgramB: TOKEN_2022_PROGRAM,
    positionAuthority: manager,
    position,
    positionTokenAccount: nftAccount,
    tokenMintA: WSOL_MINT,
    tokenMintB: mint,
    tokenOwnerAccountA: wsol,
    tokenOwnerAccountB: toro,
    tokenVaultA: whirl.tokenVaultA,
    tokenVaultB: whirl.tokenVaultB,
    tickArrayLower: deriveTickArrayPda(pool, getStartTickIndex(f.tickLowerIndex, whirl.tickSpacing)),
    tickArrayUpper: deriveTickArrayPda(pool, getStartTickIndex(f.tickUpperIndex, whirl.tickSpacing)),
    liquidityAmount: delta,
  }
  return {
    f,
    delta,
    lo,
    hi,
    stake,
    transfer,
    whirl,
    args,
    wsol,
    toro,
    seed,
    span,
    wRent,
    tRent,
    reserveFloor: reserveRentFloor(res, reserveRent) + BigInt(Math.ceil(reserveCushion * 1e9)),
    epoch: epoch.epoch,
    slot: accounts.context.slot,
    addresses: [payer, manager, position, reserve, stakePool, toroAta, nftAccount, wsol, toro].map((k) =>
      k.toBase58()
    ),
  }
}
type Env = Awaited<ReturnType<typeof environment>>
export function ceiling(e: Env, nav: bigint) {
  return restoreBudget(
    e.lo,
    e.hi,
    e.delta,
    nav,
    e.transfer.transferFeeBasisPoints,
    BigInt(e.wRent + e.tRent),
    fee,
  )
}
function custody(e: Env, amountA: bigint) {
  return [[e.wsol, WSOL_MINT, TOKEN_PROGRAM, 165, e.wRent, amountA], [
    e.toro,
    mint,
    TOKEN_2022_PROGRAM,
    e.span,
    e.tRent,
    0n,
  ]].flatMap((row) => {
    const [account, token, program, span, rent, amount] = row as [
      PublicKey,
      PublicKey,
      PublicKey,
      number,
      number,
      bigint,
    ]
    return [
      SystemProgram.createAccountWithSeed({
        fromPubkey: payer,
        basePubkey: payer,
        newAccountPubkey: account,
        seed: e.seed,
        lamports: toSafe(BigInt(rent) + amount),
        space: span,
        programId: program,
      }),
      createInitializeAccount3Instruction(account, token, payer, program),
    ]
  })
}
function close(e: Env) {
  return [
    createCloseAccountInstruction(e.wsol, payer, payer, [], TOKEN_PROGRAM),
    createCloseAccountInstruction(e.toro, payer, payer, [], TOKEN_2022_PROGRAM),
  ]
}
// Published SPL/Sanctum stake-pool instructions 25/26 use identical account metas
// to 14/16 and append a little-endian minimum receipt/SOL output value.
function withMinimum(ix: TransactionInstruction, tag: 25 | 26, amount: bigint) {
  const d = Buffer.alloc(17)
  ix.data.copy(d)
  d[0] = tag
  d.writeBigUInt64LE(amount, 9)
  ix.data = d
  return ix
}
export function pullCashFloor(e: Env) {
  const { a, b } = positionAmounts(e.lo, e.hi, e.whirl.sqrtPrice, e.delta, false), f = e.stake.solWithdrawalFee
  const fees = f.numerator ? ceil(b * f.numerator, f.denominator) : 0n
  const redeem = (b - fees) * e.stake.totalLamports / e.stake.poolTokenSupply
  return { redeem, delta: a + redeem - fee }
}
function instructions(e: Env, kind: Kind, stake = e.stake) {
  const restore = kind === 'restore', amounts = positionAmounts(e.lo, e.hi, e.whirl.sqrtPrice, e.delta, restore)
  const { a, b } = amounts, gross = grossReceipt(b, e.transfer.transferFeeBasisPoints, e.transfer.maximumFee)
  const common = { stakePool, reserveStake: reserve, poolMint: mint, managerFeeAccount: feeAccount }
  if (!restore) {
    const take = ixDecreaseLiquidityV2({ ...e.args, tokenMinA: a, tokenMinB: 0n })
    return [
      ...custody(e, 0n),
      take,
      ...(b
        ? [
          ixWithdrawWithheldFromAccounts({ mint, destination: e.toro, authority: manager, sources: [e.toro] }),
          withMinimum(
            ixWithdrawSol({
              ...common,
              burner: payer,
              burnerTokenAccount: e.toro,
              recipientSol: payer,
              poolTokens: b,
            }),
            26,
            pullCashFloor(e).redeem,
          ),
        ]
        : []),
      ...close(e),
    ]
  }
  const cost = ceil(gross * stake.totalLamports, stake.poolTokenSupply)
  if (cost * stake.poolTokenSupply / stake.totalLamports !== gross) {
    throw Error('Deposit cannot mint exact dedicated balance')
  }
  return [
    ...custody(e, a),
    ...(cost
      ? [
        withMinimum(
          ixDepositSol({
            ...common,
            funder: payer,
            destinationTokenAccount: e.toro,
            referrerTokenAccount: e.toro,
            lamports: cost,
          }),
          25,
          gross,
        ),
      ]
      : []),
    createApproveInstruction(e.wsol, manager, payer, a, [], TOKEN_PROGRAM),
    createApproveInstruction(e.toro, manager, payer, gross, [], TOKEN_2022_PROGRAM),
    ixIncreaseLiquidityV2({ ...e.args, tokenMaxA: a, tokenMaxB: gross }),
    ...close(e),
  ]
}
export const data = (a: any): Buffer => Buffer.from(a.data[0], 'base64')
function checkPosition(x: any, e: Env, l: bigint) {
  const p = parsePosition(data(x))
  if (
    p.tickLowerIndex !== e.f.tickLowerIndex || p.tickUpperIndex !== e.f.tickUpperIndex || p.liquidity !== l ||
    !p.positionMint.equals(key(e.f.nftMint)) || !p.whirlpool.equals(pool)
  ) throw Error('Position postcondition failed')
}
export async function checkWire(e: Env, kind: Kind | 'pair', bytes: Uint8Array, signed: boolean, cap: bigint) {
  const config = { encoding: 'base64', commitment: 'finalized', minContextSlot: e.slot }
  for (let i = 0; i < 24; i++) {
    const [pre, sim] = await Promise.all([
      rpc('getMultipleAccounts', [e.addresses, config]),
      rpc('simulateTransaction', [
        Buffer.from(bytes).toString('base64'),
        { ...config, sigVerify: signed, accounts: { encoding: 'base64', addresses: e.addresses } },
      ]),
    ])
    if (sim.value.err) {
      throw Error(
        'Flagship simulation ' + JSON.stringify(sim.value.err) + ' ' +
          (sim.value.logs ?? []).slice(-4).join(' '),
      )
    }
    if (pre.context.slot !== sim.context.slot) continue
    const after = sim.value.accounts, before = pre.value
    if (!Array.isArray(after) || !after[0] || !after[1]) throw Error('Incomplete post-simulation accounts')
    const side = sideReturnBudget(readJournal()),
      ms = after[1].lamports,
      ps = after[0].lamports,
      change = ps - before[0].lamports
    if (ms < floor || ps < floor + side || ms !== before[1].lamports) {
      throw Error('Wallet floor, side restoration or manager SOL changed')
    }
    if (sim.value.fee !== undefined && sim.value.fee !== Number(fee)) throw Error('Changed transaction fee')
    if (
      kind === 'pull' &&
      (change <= 0 || BigInt(change) < pullCashFloor(e).delta ||
        BigInt(before[0].lamports - floor - side) + pullCashFloor(e).delta < cap)
    ) throw Error('Pull cannot fund guaranteed restoration above floors')
    if (kind === 'restore' && -BigInt(change) > cap) throw Error('Restoration costs exceed reserved maximum')
    if (before[7] || before[8] || after[7]?.lamports || after[8]?.lamports) {
      throw Error('Dedicated custody did not close')
    }
    if (BigInt(after[3].lamports) < e.reserveFloor) throw Error('Stake reserve rent breached')
    if (
      !data(before[6]).equals(data(after[6])) || before[6].owner !== after[6].owner ||
      before[6].lamports !== after[6].lamports ||
      data(after[5]).readBigUInt64LE(64) < data(before[5]).readBigUInt64LE(64)
    ) throw Error('NFT changed or preexisting operator receipts were spent')
    checkPosition(before[2], e, BigInt(e.f.liquidity) - (kind === 'restore' ? e.delta : 0n))
    checkPosition(after[2], e, BigInt(e.f.liquidity) - (kind === 'pull' ? e.delta : 0n))
    return {
      slot: sim.context.slot as number,
      payerBefore: before[0].lamports as number,
      payerAfter: ps as number,
      managerAfter: ms as number,
      payerDelta: change as number,
      sideRestorationLamports: side,
      units: sim.value.unitsConsumed as number,
      stakeAfter: parseStakePoolData(data(after[4])),
    }
  }
  throw Error('Could not match simulation and finalized prestate bank')
}
export async function proposal(e: Env, kind: Kind, nav: bigint, cap: bigint) {
  if (ceil(e.stake.totalLamports * unit, e.stake.poolTokenSupply) > nav || ceiling(e, nav) > cap) {
    throw Error('Stake NAV, transfer-fee or rent exceeds frozen restoration policy')
  }
  const block = await conn.getLatestBlockhash('finalized')
  const compile = (ixs: TransactionInstruction[]) =>
    buildV1Transaction({
      feePayer: payer,
      recentBlockhash: block.blockhash,
      instructions: ixs,
      config: { computeUnitLimit: 900000, priorityFeeLamports: 1000 },
    })
  const ixs = instructions(e, kind),
    tx = compile(ixs),
    check = await checkWire(e, kind, tx.serializedTx, false, cap)
  let pair
  if (kind === 'pull') {
    const cycle = compile([...ixs, ...instructions(e, 'restore', check.stakeAfter)])
    pair = await checkWire(e, 'pair', cycle.serializedTx, false, cap)
    if (-(BigInt(pair.payerDelta - check.payerDelta)) + fee > cap) {
      throw Error('Paired restore exceeds cash allocation')
    }
  }
  return { tx, block, check, pair }
}

