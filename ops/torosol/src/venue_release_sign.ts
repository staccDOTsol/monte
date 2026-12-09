// bun run src/venue_release_sign.ts sign-pending <prepared-wire> <new-signed-wire>
import fs from 'node:fs'
import { Connection, Keypair } from '@solana/web3.js'
import { loadManagerKeypair, loadOrcaAuthKeypair, RPC_URL } from './config'
import {
  ed25519SignWithKeypair,
  inspectV1TransactionWire,
  verifyV1Signature,
  V1_MAX_TX_BYTES,
} from './lib_v1_atomic_claim'
import {
  completed,
  hash,
  managerAddress,
  payerAddress,
  planHash,
  readJournal,
  readPlan,
  takeWriterLock,
  type Attempt,
  type Journal,
  type Plan,
} from './lib/venue_release/journal'

const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
type Roles = { payer: string; manager: string }

export function pendingPosition(journal: Journal | null, plan: Plan): Attempt {
  if (!journal || journal.version !== 1 || journal.planHash !== planHash)
    throw Error('Expected current Venue release journal')
  const attempts = journal.attempts.filter((a) => a.state === 'pending')
  const a = attempts[0]
  if (
    attempts.length !== 1 ||
    journal.attempts.at(-1) !== a ||
    !a ||
    a.signature ||
    a.id !== a.wireHash ||
    !/^[a-f0-9]{64}$/.test(a.id)
  )
    throw Error('Expected exactly one unsigned pending Venue journal entry')
  if (
    !Number.isSafeInteger(a.expires) ||
    a.expires <= 0 ||
    !Number.isSafeInteger(a.preparedSlot) ||
    a.preparedSlot <= 0
  )
    throw Error('Invalid prepared block lifetime')
  if (
    !['claim', 'pull', 'restore', 'close'].includes(a.kind) ||
    journal.mode !== (a.kind === 'restore' ? 'restoring' : 'funding')
  )
    throw Error('Pending operation conflicts with journal phase')
  if (!Array.isArray(a.subjects) || !a.subjects.length || new Set(a.subjects).size !== a.subjects.length)
    throw Error('Unexpected operation subjects')
  if (a.kind === 'close') {
    if (a.subjects.length > 7) throw Error('Closure exceeds the prepared batch limit')
  } else {
    const subject = a.subjects[0]!
    if (a.subjects.length !== 1 || !plan.positions.some((row) => row.position === subject))
      throw Error('Pending position is outside the pinned Venue plan')
    if (a.kind === 'claim' && !plan.orca.sideFeeSources.some((row) => row.position === subject))
      throw Error('Unexpected fee source')
    if (a.kind === 'restore' && !completed(journal, 'pull', subject))
      throw Error('Position has no finalized withdrawal')
  }
  return a
}
export function inspectPrepared(raw: Buffer, a: Attempt, roles: Roles) {
  if (raw.length > V1_MAX_TX_BYTES) throw Error('Oversized Venue transaction')
  const parsed = inspectV1TransactionWire(raw)
  const msg = raw.subarray(0, parsed.messageBytesLen)
  if (hash(msg) !== a.wireHash || raw.subarray(parsed.messageBytesLen).some((b) => b !== 0))
    throw Error('Expected the exact unsigned journal message')
  const expected = a.kind === 'close' ? [roles.payer] : [roles.payer, roles.manager]
  if (
    roles.payer === roles.manager ||
    parsed.feePayer !== roles.payer ||
    parsed.numRequiredSignatures !== expected.length ||
    expected.some((role, i) => parsed.staticAddresses[i] !== role)
  )
    throw Error('Unexpected required signer roles')
  if (
    parsed.numAddresses > 64 ||
    new Set(parsed.staticAddresses).size !== parsed.numAddresses ||
    !parsed.numInstructions ||
    a.subjects.some((s) => !parsed.staticAddresses.includes(s))
  )
    throw Error('Unexpected accounts for this operation')
  return parsed
}
export function signPrepared(raw: Buffer, a: Attempt, roles: Roles, keypairs: Keypair[]) {
  const decoded = inspectPrepared(raw, a, roles)
  if (
    keypairs.length !== decoded.numRequiredSignatures ||
    keypairs.some((key, i) => key.publicKey.toBase58() !== decoded.staticAddresses[i])
  )
    throw Error('Configured signing key does not match its Venue role')
  const result = Buffer.from(raw),
    msg = result.subarray(0, decoded.messageBytesLen)
  for (const [i, kp] of keypairs.entries()) {
    const signature = ed25519SignWithKeypair(msg, kp)
    if (!verifyV1Signature(msg, signature, kp.publicKey))
      throw Error('Detached signature verification failed')
    result.set(signature, decoded.messageBytesLen + i * 64)
  }
  return result
}
export function assertCurrentBlock(valid: boolean, height: number, expires: number) {
  if (!valid || !Number.isSafeInteger(height) || height >= expires)
    throw Error('Prepared blockhash expired or is unavailable; reconcile the pending operation')
}
async function main() {
  const [mode, input, output, ...extra] = process.argv.slice(2)
  if (mode !== 'sign-pending' || !input || !output || extra.length)
    throw Error('Expected sign-pending <prepared-wire> <new-signed-wire>')
  if (fs.existsSync(output)) throw Error('Signed output already exists')
  if (!fs.statSync(input).isFile() || fs.statSync(input).size > V1_MAX_TX_BYTES)
    throw Error('Expected one native-v1 wire file')
  const release = takeWriterLock()
  try {
    const journal = readJournal()
    if (!journal) throw Error('No Venue release position journal')
    const plan = readPlan(journal.sideTrimPercent)
    const a = pendingPosition(journal, plan),
      raw = fs.readFileSync(input),
      roles = { payer: payerAddress, manager: managerAddress }
    const decoded = inspectPrepared(raw, a, roles)
    const conn = new Connection(RPC_URL, 'confirmed')
    const context = { commitment: 'confirmed' as const, minContextSlot: a.preparedSlot }
    const [network, height, valid] = await Promise.all([
      conn.getGenesisHash(),
      conn.getBlockHeight(context),
      conn.isBlockhashValid(decoded.recentBlockhash, context),
    ])
    if (network !== genesis) throw Error('Expected Solana mainnet')
    assertCurrentBlock(valid.value, height, a.expires)
    const keys: Keypair[] = []
    try {
      keys.push(loadOrcaAuthKeypair())
      if (decoded.numRequiredSignatures === 2) keys.push(loadManagerKeypair())
    } catch {
      throw Error('Unable to load the configured Venue signing keypair files')
    }
    const signed = signPrepared(raw, a, roles, keys)
    fs.writeFileSync(output, signed, { flag: 'wx', mode: 0o600, flush: true })
    console.log(
      JSON.stringify({
        kind: a.kind,
        subjects: a.subjects,
        messageSha256: a.wireHash,
        signers: keys.map((k) => k.publicKey.toBase58()),
        signedFile: output,
      }),
    )
  } finally {
    release()
  }
}
if (import.meta.main)
  main().catch((error) => {
    console.error(String(error instanceof Error ? error.message : error).replace(/https?:\/\/\S+/g, '[RPC]'))
    process.exitCode = 1
  })

