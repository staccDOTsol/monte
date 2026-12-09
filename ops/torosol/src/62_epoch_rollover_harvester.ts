#!/usr/bin/env bun
/** toroSOL stake updates and fee-only burn. The default mode performs public reads and simulation. */
import { getAccountLenForMint, getTransferFeeConfig, unpackAccount, unpackMint } from '@solana/spl-token'
import { Keypair, PublicKey } from '@solana/web3.js'
import {
  loadDeployment,
  loadManagerKeypair,
  RPC_URL,
  SANCTUM_STAKE_POOL_PROGRAM,
  TOKEN_2022_PROGRAM,
} from './config'
import { SAFE_RECIPIENT_331 } from './lib_v1_atomic_claim'
import { buildRolloverMaintenance, rolloverPhase } from './lib/epoch_rollover'
import {
  parseStakePoolData,
  parseValidatorListData,
  VALIDATOR_LIST_HEADER_SIZE,
  VALIDATOR_STAKE_INFO_SIZE,
} from './sanctum'
import { confirmByPolling, createConnection } from './tx'
import { deriveAta } from './whirlpool'

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!response.ok) throw new Error('Rollover RPC request failed')
  const result = (await response.json()) as { error?: { code: number }; result?: T }
  if (result.error || result.result === undefined)
    throw new Error(method + ' failed, RPC code ' + result.error?.code)
  return result.result
}

export async function runEpochMaintenance(execute = false) {
  const connection = createConnection()
  // Read the processed bank throughout. Waiting for confirmation can consume the entire six-slot window.
  const epoch = await connection.getEpochInfo('processed')
  const phase = rolloverPhase(epoch)
  const context = { phase, epoch: epoch.epoch, slot: epoch.absoluteSlot, slotIndex: epoch.slotIndex }
  if (phase !== 'rollover') return { ...context, status: 'skipped' }
  const dep = loadDeployment()
  if (!dep) throw new Error('Missing toroSOL deployment')
  const stakePool = new PublicKey(dep.stakePool),
    mint = new PublicKey(dep.mint)
  const validatorList = new PublicKey(dep.validatorList)
  const payer = SAFE_RECIPIENT_331,
    feeAta = deriveAta(payer, mint, TOKEN_2022_PROGRAM)
  const snap = await connection.getMultipleAccountsInfoAndContext([stakePool, validatorList, mint, feeAta], {
    commitment: 'processed',
    minContextSlot: epoch.absoluteSlot,
  })
  const [pool, list, mintAccount, feeAccount] = snap.value
  if (
    !pool?.owner.equals(SANCTUM_STAKE_POOL_PROGRAM) ||
    pool.data[0] !== 1 ||
    !list?.owner.equals(SANCTUM_STAKE_POOL_PROGRAM) ||
    list.data[0] !== 2 ||
    list.data.length < VALIDATOR_LIST_HEADER_SIZE ||
    !mintAccount
  )
    throw new Error('Invalid toroSOL stake-pool snapshot')
  const state = parseStakePoolData(pool.data)
  const count = list.data.readUInt32LE(5)
  if (
    !state.validatorList.equals(validatorList) ||
    !state.poolMint.equals(mint) ||
    list.data.length < VALIDATOR_LIST_HEADER_SIZE + count * VALIDATOR_STAKE_INFO_SIZE
  )
    throw new Error('Inconsistent validator list')
  const token = unpackMint(mint, mintAccount, TOKEN_2022_PROGRAM)
  const transferFee = getTransferFeeConfig(token)
  const canCollect = transferFee?.withdrawWithheldAuthority.equals(payer) && feeAccount
  if (canCollect) {
    const dest = unpackAccount(feeAta, feeAccount, TOKEN_2022_PROGRAM)
    if (!dest.owner.equals(payer) || !dest.mint.equals(mint)) throw new Error('Invalid fee recipient')
  }
  const manager = execute ? loadManagerKeypair() : undefined
  if (manager && !manager.publicKey.equals(payer)) throw new Error('Incorrect toroSOL authority')
  const escrowKey = Keypair.generate()
  const bytes = getAccountLenForMint(token)
  const [blockhash, rent] = await Promise.all([
    connection.getLatestBlockhash({ commitment: 'processed', minContextSlot: snap.context.slot }),
    connection.getMinimumBalanceForRentExemption(bytes, 'processed'),
  ])
  const plan = buildRolloverMaintenance({
    stakePool,
    state,
    validators: parseValidatorListData(list.data),
    epoch: epoch.epoch,
    payer,
    feeAta,
    withheld: canCollect && transferFee ? transferFee.withheldAmount : 0n,
    burnPct: Number(process.env.BURN_RATIO_PCT ?? 60),
    decimals: token.decimals,
    blockhash: blockhash.blockhash,
    escrow: { address: escrowKey.publicKey, bytes, rent },
    signers: manager ? [manager, escrowKey] : undefined,
  })
  if (!plan) return { ...context, status: 'current' }
  const endSlot = epoch.absoluteSlot - epoch.slotIndex + 5
  const config = { commitment: 'processed' as const, minContextSlot: snap.context.slot }
  const raw = Buffer.from(plan.transaction.serializedTx).toString('base64')
  const [fee, cash, simulation] = await Promise.all([
    rpc<{ value: number | null }>('getFeeForMessage', [
      Buffer.from(plan.transaction.messageBytes).toString('base64'),
      config,
    ]),
    connection.getBalance(payer, config),
    rpc<{
      context: { slot: number }
      value: { err: unknown; unitsConsumed?: number; accounts?: ({ lamports: number } | null)[] }
    }>('simulateTransaction', [
      raw,
      {
        ...config,
        encoding: 'base64',
        sigVerify: execute,
        replaceRecentBlockhash: false,
        accounts: { encoding: 'base64', addresses: [payer.toBase58()] },
      },
    ]),
  ])
  if (simulation.value.err)
    throw new Error('Epoch maintenance simulation failed: ' + JSON.stringify(simulation.value.err))
  if (
    fee.value === null ||
    cash - fee.value - (plan.burned ? rent : 0) < 250_000_000 ||
    (simulation.value.accounts?.[0]?.lamports ?? 0) < 250_000_000
  )
    throw new Error('Insufficient fee-payer balance above 0.25 SOL')
  const result = {
    ...context,
    simulationSlot: simulation.context.slot,
    burnedAtoms: plan.burned.toString(),
    accountLocks: plan.transaction.staticAddresses.length,
    bytes: plan.transaction.txBytesLength,
    units: simulation.value.unitsConsumed,
  }
  if (simulation.context.slot > endSlot) return { ...result, status: 'window_closed' }
  if (!execute) return { ...result, status: 'simulated' }
  const beforeSend = await connection.getEpochInfo({
    commitment: 'processed',
    minContextSlot: simulation.context.slot,
  })
  if (beforeSend.epoch !== epoch.epoch || rolloverPhase(beforeSend) !== 'rollover')
    return { ...result, status: 'window_closed' }
  const signature = await rpc<string>('sendTransaction', [
    raw,
    {
      encoding: 'base64',
      skipPreflight: false,
      preflightCommitment: 'processed',
      minContextSlot: beforeSend.absoluteSlot,
      maxRetries: 0,
    },
  ])
  const confirmed = await confirmByPolling(connection, signature, blockhash.lastValidBlockHeight)
  if (confirmed.err) throw new Error('Epoch maintenance execution failed: ' + JSON.stringify(confirmed.err))
  return { ...result, status: 'confirmed', signature }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const execute = args.includes('--execute') && !args.includes('--dry-run') && process.env.DRY_RUN === '0'
  console.log(JSON.stringify(await runEpochMaintenance(execute)))
}

