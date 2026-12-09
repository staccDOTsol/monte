import {
  createCloseAccountInstruction,
  createInitializeAccount3Instruction,
  createTransferCheckedInstruction,
} from '@solana/spl-token'
import { TOKEN_2022_PROGRAM } from '../config'
import { PublicKey, Keypair, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import { buildV1Transaction } from '../lib_v1_atomic_claim'
import {
  ixBurnChecked2022,
  ixUpdateStakePoolBalance,
  ixUpdateValidatorListBalance,
  ixWithdrawWithheldFromMint,
  validatorStakePairs,
  type ParsedStakePool,
  type ParsedValidatorInfo,
} from '../sanctum'

export function rolloverPhase({ slotIndex, slotsInEpoch }: { slotIndex: number; slotsInEpoch: number }) {
  if (
    !Number.isSafeInteger(slotIndex) ||
    !Number.isSafeInteger(slotsInEpoch) ||
    slotIndex < 0 ||
    slotIndex >= slotsInEpoch
  )
    throw new Error('Invalid epoch slot')
  if (slotIndex <= 5) return 'rollover'
  if (slotsInEpoch - slotIndex <= 15) return 'prepare'
  return 'idle'
}

export function assertRolloverBudget(accountLocks: number, bytes: number) {
  if (!Number.isInteger(accountLocks) || accountLocks <= 0 || accountLocks > 64)
    throw new Error('Exceeds 64 account locks')
  if (!Number.isInteger(bytes) || bytes <= 0 || bytes > 4096) throw new Error('Exceeds 4096 bytes')
}

/** Build the permissionless stake updates and the configured burn of newly withheld fees. */
export function buildRolloverMaintenance(args: {
  stakePool: PublicKey
  state: ParsedStakePool
  validators: ParsedValidatorInfo[]
  epoch: number
  payer: PublicKey
  feeAta: PublicKey
  withheld: bigint
  burnPct: number
  decimals: number
  blockhash: string
  escrow: { address: PublicKey; bytes: number; rent: number }
  signers?: Keypair[]
}) {
  if (args.validators.length > 25) throw new Error('More than 25 inline validators')
  if (!Number.isInteger(args.burnPct) || args.burnPct < 0 || args.burnPct > 100 || args.withheld < 0n) {
    throw new Error('Invalid transfer-fee burn amount')
  }
  const epoch = BigInt(args.epoch)
  const { state, stakePool } = args
  if (state.lastUpdateEpoch > epoch || args.validators.some((v) => v.lastUpdateEpoch > epoch)) {
    throw new Error('Future stake-pool epoch')
  }
  const instructions: TransactionInstruction[] = []
  if (args.validators.some((v) => v.lastUpdateEpoch < epoch)) {
    const pairs = validatorStakePairs(stakePool, args.validators)
    // The stake-pool client batches at most five validator pairs per update.
    for (let startIndex = 0; startIndex < pairs.length; startIndex += 5) {
      const chunk = args.validators.slice(startIndex, startIndex + 5)
      if (chunk.some((v) => v.lastUpdateEpoch < epoch))
        instructions.push(
          ixUpdateValidatorListBalance({
            stakePool,
            validatorList: state.validatorList,
            reserveStake: state.reserveStake,
            startIndex,
            validatorPairs: pairs.slice(startIndex, startIndex + 5),
          }),
        )
    }
  }
  const update = ixUpdateStakePoolBalance({
    stakePool,
    validatorList: state.validatorList,
    reserveStake: state.reserveStake,
    managerFeeAccount: state.managerFeeAccount,
    poolMint: state.poolMint,
  })
  if (state.lastUpdateEpoch < epoch || instructions.length) instructions.push(update)
  const burned = (args.withheld * BigInt(args.burnPct)) / 100n
  if (burned > 0n) {
    // Isolate this snapshot's fees. If another keeper changes the amount, the transfer or close fails.
    // No existing user/treasury token balance can fund the burn.
    const account = args.escrow.address
    const remainder = args.withheld - burned
    instructions.push(
      SystemProgram.createAccount({
        fromPubkey: args.payer,
        newAccountPubkey: account,
        lamports: args.escrow.rent,
        space: args.escrow.bytes,
        programId: TOKEN_2022_PROGRAM,
      }),
      createInitializeAccount3Instruction(account, state.poolMint, args.payer, TOKEN_2022_PROGRAM),
      ixWithdrawWithheldFromMint({ mint: state.poolMint, destination: account, authority: args.payer }),
      ixBurnChecked2022({
        account,
        mint: state.poolMint,
        authority: args.payer,
        amount: burned,
        decimals: args.decimals,
      }),
    )
    if (remainder > 0n)
      instructions.push(
        createTransferCheckedInstruction(
          account,
          state.poolMint,
          args.feeAta,
          args.payer,
          remainder,
          args.decimals,
          [],
          TOKEN_2022_PROGRAM,
        ),
      )
    instructions.push(
      createCloseAccountInstruction(account, args.payer, args.payer, [], TOKEN_2022_PROGRAM),
      update,
    )
  }
  if (!instructions.length) return null
  const transaction = buildV1Transaction({
    feePayer: args.payer,
    recentBlockhash: args.blockhash,
    instructions,
    signers: args.signers,
    config: { computeUnitLimit: 1_400_000 },
  })
  assertRolloverBudget(transaction.staticAddresses.length, transaction.txBytesLength)
  return { burned, instructions, transaction }
}

