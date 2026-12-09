import { expect, test } from 'bun:test'
import { PublicKey, SystemProgram, SystemInstruction, type AccountInfo } from '@solana/web3.js'
import { AccountState, AccountType, ExtensionType, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token'
import { managerAddress, payerAddress } from './journal'
import { prepareSideCustody, sideCustodyAddress, sideCustodyBalance, sideCustodySeed, sideCustodySize } from './side_custody'

const manager = new PublicKey(managerAddress)
const mint = PublicKey.unique()
const rent = 2_157_600
function account(): AccountInfo<Buffer> {
  const data = Buffer.alloc(sideCustodySize)
  mint.toBuffer().copy(data, 0)
  manager.toBuffer().copy(data, 32)
  data.writeBigUInt64LE(82n, 64)
  data[108] = AccountState.Initialized
  data[165] = AccountType.Account
  data.writeUInt16LE(ExtensionType.TransferFeeAmount, 166)
  data.writeUInt16LE(8, 168)
  data.writeBigUInt64LE(9n, 170) // Withheld transfer fees never count as usable custody.
  data.writeUInt16LE(ExtensionType.ImmutableOwner, 178)
  return { data, owner: TOKEN_2022_PROGRAM_ID, lamports: rent, executable: false, rentEpoch: 0 }
}

test('address derives from manager, unique release seed and Token-2022; payer funds a single atomic creation', async () => {
  expect(sideCustodyAddress.equals(await PublicKey.createWithSeed(manager, sideCustodySeed, TOKEN_2022_PROGRAM_ID))).toBe(true)
  expect(sideCustodyAddress.toBase58()).toBe('DTVEfL9mDcPwXNbPAJLR9GowfZXLsJgnTp9fd9iAW7ED')
  const result = prepareSideCustody(null, mint, rent)
  expect(result.instructions).toHaveLength(4)
  const transfer = SystemInstruction.decodeTransfer(result.instructions[0]!)
  expect([transfer.fromPubkey.toBase58(), transfer.toPubkey.toBase58(), transfer.lamports]).toEqual([payerAddress, sideCustodyAddress.toBase58(), BigInt(rent)])
  const allocate = SystemInstruction.decodeAllocateWithSeed(result.instructions[1]!)
  expect([allocate.basePubkey.toBase58(), allocate.seed, allocate.space, allocate.programId.toBase58()]).toEqual([managerAddress, sideCustodySeed, 182, TOKEN_2022_PROGRAM_ID.toBase58()])
  expect(result.instructions[1]!.keys.filter(k => k.isSigner).map(k => k.pubkey.toBase58())).toEqual([managerAddress])
  expect(result.instructions.slice(2).map(ix => ix.programId.toBase58())).toEqual([TOKEN_2022_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map(k => k.toBase58()))
})
test('prefunded empty system address is topped up by only the shortfall; initialized balance skips setup', () => {
  const info = { ...account(), owner: SystemProgram.programId, data: Buffer.alloc(0), lamports: 88 }
  expect(prepareSideCustody(info, mint, rent).rent).toBe(rent - 88)
  expect(prepareSideCustody({ ...info, lamports: rent + 1 }, mint, rent).instructions.length).toBe(3)
  expect(prepareSideCustody(account(), mint, rent)).toEqual({ balance: 82n, rent: 0, instructions: [] })
  expect(() => prepareSideCustody({ ...account(), lamports: rent - 1 }, mint, rent)).toThrow()
})
test('rejects mismatched manager, mint, executable, unexpected extensions, uninitialized, frozen, native, delegated and close-authorized state', () => {
  const corrupt = [
    (i: AccountInfo<Buffer>) => i.data.fill(0, 0, 32),
    (i: AccountInfo<Buffer>) => i.data.fill(0, 32, 64),
    (i: AccountInfo<Buffer>) => { i.executable = true },
    (i: AccountInfo<Buffer>) => i.data.writeUInt16LE(ExtensionType.MemoTransfer, 178),
    (i: AccountInfo<Buffer>) => { i.data[108] = AccountState.Uninitialized },
    (i: AccountInfo<Buffer>) => { i.data[108] = AccountState.Frozen },
    (i: AccountInfo<Buffer>) => i.data.writeUInt32LE(1, 109),
    (i: AccountInfo<Buffer>) => i.data.writeUInt32LE(1, 72),
    (i: AccountInfo<Buffer>) => i.data.writeBigUInt64LE(1n, 121),
    (i: AccountInfo<Buffer>) => i.data.writeUInt32LE(1, 129),
    (i: AccountInfo<Buffer>) => { i.owner = SystemProgram.programId },
  ]
  for (const mutate of corrupt) {
    const info = account()
    mutate(info)
    expect(() => sideCustodyBalance(info, mint)).toThrow()
  }
})

