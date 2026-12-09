import type { AccountInfo, PublicKey } from '@solana/web3.js'
import { ORCA_WHIRLPOOL_PROGRAM, SANCTUM_STAKE_POOL_PROGRAM, TOKEN_2022_PROGRAM } from '../config'

export const BLOCKED_CORE_PROBE_MS = 60_000
export const BLOCKED_CORE_HEARTBEAT_MS = 300_000
type Account = Pick<AccountInfo<Buffer>, 'owner' | 'data'> | null | undefined

export function coreAccountIssues(accounts: readonly Account[], pool: PublicKey): string[] {
  const rules = [
    ['whirlpool', ORCA_WHIRLPOOL_PROGRAM, 653],
    ['position', ORCA_WHIRLPOOL_PROGRAM, 144],
    ['stakePool', SANCTUM_STAKE_POOL_PROGRAM, 1],
    ['mint', TOKEN_2022_PROGRAM, 82],
  ] as const
  const issues: string[] = []
  rules.forEach(([name, owner, minLength], index) => {
    const a = accounts[index]
    if (!a) issues.push(`missing:${name}`)
    else if (!a.owner.equals(owner) || a.data.length < minLength) issues.push(`invalid:${name}`)
    else if (name === 'position' && !a.data.subarray(8, 40).equals(pool.toBuffer())) issues.push('invalid:position_pool')
  })
  return issues
}

export function shouldReportCoreBlock(previous: string, current: string, elapsedMs: number) {
  return previous !== current || elapsedMs >= BLOCKED_CORE_HEARTBEAT_MS
}

