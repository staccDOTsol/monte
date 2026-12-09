// bun run src/venue_flagship_sign.ts sign-pending <prepared-wire> <new-signed-wire>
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
  flagship,
  readState,
  requireFrozenFlagship,
  type FrozenFlagship,
} from './lib/venue_release/flagship_standby'
import { hash, managerAddress, payerAddress, takeWriterLock } from './lib/venue_release/journal'
import { assertCurrentBlock } from './venue_release_sign'

const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const flagshipJournalName = 'flagship-operations.json'
type Roles = { payer: string; manager: string }

export interface FlagshipAttempt {
  kind: 'pull' | 'restore'
  state: 'prepared' | 'failed' | 'expired' | 'confirmed'
  wireHash: string
  preparedSlot: number
  expires: number
  minimumPayerDelta: number
  signature?: string
}

export interface FlagshipJournal extends FrozenFlagship {
  version: 1
  phase: 'prepared' | 'pulled' | 'restored'
  delta: string
  maximumRestoreLamports: number
  maximumNavLamportsPerToro: string
  feeEpoch: number
  reviewBySlot: number
  attempts: FlagshipAttempt[]
  pullSignature?: string
  restoreSignature?: string
}

export function pendingFlagshipAttempt(
  journal: FlagshipJournal | null,
  frozen: FrozenFlagship,
): FlagshipAttempt {
  if (
    !journal ||
    journal.version !== 1 ||
    !Array.isArray(journal.attempts) ||
    journal.requestId !== frozen.requestId ||
    journal.liquidity !== frozen.liquidity ||
    journal.tickLowerIndex !== frozen.tickLowerIndex ||
    journal.tickUpperIndex !== frozen.tickUpperIndex ||
    !Object.entries(flagship).every(([k, v]) => journal[k as keyof FlagshipJournal] === v)
  ) {
    throw Error('Expected current flagship operation journal matching frozen checkpoint')
  }
  const active = journal.attempts.filter((a) => a.state === 'prepared')
  const a = active[0]
  if (
    active.length !== 1 ||
    journal.attempts.at(-1) !== a ||
    !a ||
    a.signature ||
    !/^[a-f0-9]{64}$/.test(a.wireHash) ||
    journal.phase !== 'prepared'
  ) {
    throw Error('Expected exactly one unsigned prepared flagship journal entry')
  }
  if (
    !Number.isSafeInteger(a.expires) ||
    a.expires <= 0 ||
    !Number.isSafeInteger(a.preparedSlot) ||
    a.preparedSlot <= 0
  ) {
    throw Error('Invalid prepared block lifetime')
  }
  if (a.kind === 'pull') {
    if (journal.pullSignature) throw Error('Flagship pull already recorded')
  } else if (a.kind === 'restore') {
    if (!journal.pullSignature || journal.restoreSignature)
      throw Error('Flagship restore conflicts with journal state')
  } else {
    throw Error('Unexpected flagship attempt kind')
  }
  return a
}

export function inspectPreparedFlagship(raw: Buffer, a: FlagshipAttempt, roles: Roles) {
  if (raw.length > V1_MAX_TX_BYTES) throw Error('Oversized flagship transaction')
  const parsed = inspectV1TransactionWire(raw)
  const msg = raw.subarray(0, parsed.messageBytesLen)
  if (hash(msg) !== a.wireHash || raw.subarray(parsed.messageBytesLen).some((b) => b !== 0)) {
    throw Error('Expected the exact unsigned flagship journal message')
  }
  const expected = [roles.payer, roles.manager]
  if (
    roles.payer === roles.manager ||
    parsed.feePayer !== roles.payer ||
    parsed.numRequiredSignatures !== 2 ||
    expected.some((role, i) => parsed.staticAddresses[i] !== role)
  ) {
    throw Error('Unexpected required flagship signer roles')
  }
  if (
    parsed.numAddresses > 64 ||
    new Set(parsed.staticAddresses).size !== parsed.numAddresses ||
    !parsed.numInstructions ||
    !parsed.staticAddresses.includes(flagship.position)
  ) {
    throw Error('Unexpected accounts for flagship operation')
  }
  return parsed
}

export function signPreparedFlagship(
  raw: Buffer,
  a: FlagshipAttempt,
  roles: Roles,
  keypairs: Keypair[],
) {
  const decoded = inspectPreparedFlagship(raw, a, roles)
  if (
    keypairs.length !== 2 ||
    keypairs.some((key, i) => key.publicKey.toBase58() !== decoded.staticAddresses[i])
  ) {
    throw Error('Configured signing key does not match its flagship role')
  }
  const result = Buffer.from(raw)
  const msg = result.subarray(0, decoded.messageBytesLen)
  for (const [i, kp] of keypairs.entries()) {
    const signature = ed25519SignWithKeypair(msg, kp)
    if (!verifyV1Signature(msg, signature, kp.publicKey)) {
      throw Error('Detached signature verification failed')
    }
    result.set(signature, decoded.messageBytesLen + i * 64)
  }
  return result
}

async function main() {
  const [mode, input, output, ...extra] = process.argv.slice(2)
  if (mode !== 'sign-pending' || !input || !output || extra.length) {
    throw Error('Expected sign-pending <prepared-wire> <new-signed-wire>')
  }
  if (fs.existsSync(output)) throw Error('Signed output already exists')
  if (!fs.statSync(input).isFile() || fs.statSync(input).size > V1_MAX_TX_BYTES) {
    throw Error('Expected one native-v1 wire file')
  }
  const release = takeWriterLock()
  try {
    const frozen = requireFrozenFlagship()
    const journal = readState(flagshipJournalName) as FlagshipJournal | null
    const a = pendingFlagshipAttempt(journal, frozen)
    const raw = fs.readFileSync(input)
    const roles = { payer: payerAddress, manager: managerAddress }
    const decoded = inspectPreparedFlagship(raw, a, roles)
    const conn = new Connection(RPC_URL, 'confirmed')
    const context = { commitment: 'confirmed' as const, minContextSlot: a.preparedSlot }
    const [network, height, valid] = await Promise.all([
      conn.getGenesisHash(),
      conn.getBlockHeight(context),
      conn.isBlockhashValid(decoded.recentBlockhash, context),
    ])
    if (network !== genesis) throw Error('Expected Solana mainnet')
    assertCurrentBlock(valid.value, height, a.expires)
    let keys: Keypair[]
    try {
      keys = [loadOrcaAuthKeypair(), loadManagerKeypair()]
    } catch {
      throw Error('Unable to load the configured flagship signing keypair files')
    }
    const signed = signPreparedFlagship(raw, a, roles, keys)
    fs.writeFileSync(output, signed, { flag: 'wx', mode: 0o600, flush: true })
    console.log(
      JSON.stringify({
        kind: a.kind,
        position: flagship.position,
        requestId: frozen.requestId,
        messageSha256: a.wireHash,
        signers: keys.map((k) => k.publicKey.toBase58()),
        signedFile: output,
      }),
    )
  } finally {
    release()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(String(error instanceof Error ? error.message : error).replace(/https?:\/\/\S+/g, '[RPC]'))
    process.exitCode = 1
  })
}

