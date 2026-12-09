import { describe, expect, test } from 'bun:test'
import { PublicKey, SystemProgram } from '@solana/web3.js'
import {
  readPlan,
  planHash,
  newJournal,
  gateState,
  availableToro,
  flagshipReturnBudget,
  sideReturnBudget,
  outstanding,
  hash,
  payerAddress,
  managerAddress,
  type Kind,
  type Attempt,
} from './journal'
import { buildV1Transaction } from '../../lib_v1_atomic_claim'
import { inspectSigned, readSubset } from '../../venue_release_positions'

const plan = readPlan(),
  position = plan.positions[0]!.position
const attempt = (kind: Kind, state: Attempt['state'], toroDelta: string): Attempt => ({
  kind,
  state,
  toroDelta,
  subjects: [position],
  id: 'test',
  wireHash: 'test',
  expires: 0,
  preparedSlot: 0,
  minPayerDelta: 0,
  minToroDelta: '0',
})
describe('Venue restoration ledger', () => {
  test('loads only the 45 fixed NFT positions and limits every absolute liquidity delta', () => {
    expect(plan.positions).toHaveLength(45)
    for (const r of plan.positions) {
      expect(BigInt(r.withdrawAndReturnLiquidity)).toBeGreaterThan(0n)
      expect(BigInt(r.withdrawAndReturnLiquidity) * 100n).toBeLessThanOrEqual(
        BigInt(r.originalLiquidity) * 60n,
      )
    }
  })
  test('deeper side trims survive a restart and preserve the original mixed-position budget', () => {
    const journal = newJournal(0n, 90)
    const reloaded = readPlan(JSON.parse(JSON.stringify(journal)).sideTrimPercent)
    for (const [i, row] of reloaded.positions.entries()) {
      const original = plan.positions[i]!
      const expected = original.trimPercent === 60
        ? (BigInt(original.originalLiquidity) * 90n) / 100n
        : BigInt(original.withdrawAndReturnLiquidity)
      expect(BigInt(row.withdrawAndReturnLiquidity)).toBe(expected)
      expect(BigInt(row.originalLiquidity)).toBeGreaterThan(expected)
    }
    expect(readPlan().positions).toEqual(plan.positions)
  })
  test('reserves other NFT repayment cash until returns finalize', () => {
    const state = { version: 1, requestId: 'release', phase: 'prepared', maximumRestoreLamports: '950000000' }
    expect(() => flagshipReturnBudget(state)).toThrow('reconciled')
    expect(flagshipReturnBudget({ ...state, phase: 'pulled', pullSignature: 'signed' })).toBe(950000000)
    expect(flagshipReturnBudget({ ...state, phase: 'restored', pullSignature: 'signed', restoreSignature: 'returned' })).toBe(0)
    const j = newJournal(0n, 90)
    j.pricing = { slot: 1, claims: '0', excluded: [], minimumProceeds: 620, worstRestorationDebit: 720,
      rows: [{ position, slot: 1, minimumProceeds: 620, worstRestorationDebit: 720 }] }
    j.attempts.push(attempt('pull', 'confirmed', '3'))
    expect(sideReturnBudget(j)).toBe(720)
    j.attempts.push(attempt('restore', 'pending', '-3'))
    expect(sideReturnBudget(j)).toBe(720)
    j.attempts.at(-1)!.state = 'confirmed'
    expect(sideReturnBudget(j)).toBe(0)
  })
  test('resume selects only verified original NFTs and treats every price as a hint to requote', () => {
    const receipt = {
      frozenPositionPlan: { sha256: planHash },
      currentRouteAudit: {
        rows: [
          { position, slot: 123, minimumPullPayerDelta: 9, worstRestorePayerDelta: -12 },
          { position: plan.positions[1]!.position, error: 'HTTP 429' },
        ],
      },
    }
    expect([...readSubset(plan, receipt)]).toEqual([position])
    expect(() => readSubset(plan, ['not a position'])).toThrow('outside')
    expect(() => readSubset(plan, { ...receipt, frozenPositionPlan: { sha256: 'unrelated' } })).toThrow(
      'receipt',
    )
  })
  test('cash or token donations cannot be counted as principal earned during the release', () => {
    const j = newJournal(1000n)
    j.attempts.push(
      attempt('claim', 'confirmed', '12'),
      attempt('pull', 'pending', '150'),
      attempt('pull', 'failed', '60'),
    )
    expect(availableToro(j, 5000n)).toBe(12n)
    expect(availableToro(j, 1005n)).toBe(5n)
    expect(availableToro(j, 998n)).toBe(-2n)
  })
  test('finalized withdrawal stays outstanding across restarts, failed returns and unconfirmed retries', () => {
    const j = newJournal(1000n)
    j.attempts.push(attempt('pull', 'confirmed', '100'), attempt('restore', 'failed', '-102'))
    expect(outstanding(plan, j)).toHaveLength(1)
    expect(() => gateState('restored', plan, j)).toThrow('Outstanding')
    j.attempts.push(attempt('restore', 'pending', '-102'))
    expect(() => gateState('funded', plan, j)).toThrow('Unreconciled')
    j.attempts.at(-1)!.state = 'confirmed'
    expect(gateState('restored', plan, JSON.parse(JSON.stringify(j))).withdrawalsOutstanding).toBe(0)
  })
  test('rejects an unrelated wire or an unsigned envelope supplied as a finalized receipt', () => {
    const p = new PublicKey(payerAddress),
      m = new PublicKey(managerAddress)
    const tx = buildV1Transaction({
      feePayer: p,
      recentBlockhash: '11111111111111111111111111111111',
      instructions: [SystemProgram.transfer({ fromPubkey: p, toPubkey: m, lamports: 0 })],
    })
    const raw = Buffer.from(tx.serializedTx)
    expect(() => inspectSigned({ wireHash: '0000' }, raw)).toThrow('match')
    expect(() => inspectSigned({ wireHash: hash(tx.messageBytes) }, raw)).toThrow('signature')
  })
})

