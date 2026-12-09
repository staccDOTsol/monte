import { createHash } from 'node:crypto'
import { PublicKey, SystemProgram, type AccountInfo, type TransactionInstruction } from '@solana/web3.js'
import {
  ExtensionType, getAccountLen, getExtensionTypes, unpackAccount, TOKEN_2022_PROGRAM_ID,
  createInitializeAccount3Instruction, createInitializeImmutableOwnerInstruction,
} from '@solana/spl-token'
import { managerAddress, payerAddress } from './journal'

const managerKey = new PublicKey(managerAddress)
const payerKey = new PublicKey(payerAddress)
export const sideCustodySeed = 'venue-side90-563de85a-v1'
export const sideCustodyAddress = new PublicKey(createHash('sha256')
  .update(managerKey.toBuffer()).update(sideCustodySeed).update(TOKEN_2022_PROGRAM_ID.toBuffer()).digest())
const requiredExtensions = [ExtensionType.TransferFeeAmount, ExtensionType.ImmutableOwner]
export const sideCustodySize = getAccountLen(requiredExtensions)

/** Null means an uninitialized address; an empty prefunded system address can also be initialized. */
export function sideCustodyBalance(info: AccountInfo<Buffer> | null, mint: PublicKey): bigint | null {
  if (!info) return null
  if (info.executable) throw Error('Executable side custody')
  if (info.owner.equals(SystemProgram.programId) && info.data.length === 0) return null
  if (!info.owner.equals(TOKEN_2022_PROGRAM_ID) || info.data.length !== sideCustodySize)
    throw Error('Unexpected side custody program or size')
  const account = unpackAccount(sideCustodyAddress, info, TOKEN_2022_PROGRAM_ID)
  const extensions = getExtensionTypes(account.tlvData)
  if (!account.isInitialized || account.isFrozen || account.isNative || account.delegate || account.closeAuthority ||
      account.delegatedAmount !== 0n || !account.owner.equals(managerKey) || !account.mint.equals(mint) ||
      extensions.length !== requiredExtensions.length || requiredExtensions.some(t => !extensions.includes(t)))
    throw Error('Unexpected side custody mint, authority, state or extensions')
  return account.amount
}

export function prepareSideCustody(info: AccountInfo<Buffer> | null, mint: PublicKey, minimumRent: number) {
  if (!Number.isSafeInteger(minimumRent) || minimumRent <= 0) throw Error('Invalid side custody rent')
  const balance = sideCustodyBalance(info, mint)
  if (balance !== null) {
    if (info!.lamports < minimumRent) throw Error('Side custody below rent exemption')
    return { balance, rent: 0, instructions: [] as TransactionInstruction[] }
  }
  const rent = Math.max(0, minimumRent - (info?.lamports ?? 0))
  return { balance, rent, instructions: [
    ...(rent ? [SystemProgram.transfer({ fromPubkey: payerKey, toPubkey: sideCustodyAddress, lamports: rent })] : []),
    SystemProgram.allocate({ accountPubkey: sideCustodyAddress, basePubkey: managerKey, seed: sideCustodySeed,
      space: sideCustodySize, programId: TOKEN_2022_PROGRAM_ID }),
    createInitializeImmutableOwnerInstruction(sideCustodyAddress, TOKEN_2022_PROGRAM_ID),
    createInitializeAccount3Instruction(sideCustodyAddress, mint, managerKey, TOKEN_2022_PROGRAM_ID),
  ] }
}

