import { expect, test } from 'bun:test'
import { PublicKey } from '@solana/web3.js'
import { ORCA_WHIRLPOOL_PROGRAM, SANCTUM_STAKE_POOL_PROGRAM, TOKEN_2022_PROGRAM } from '../src/config'
import { coreAccountIssues, shouldReportCoreBlock } from '../src/lib/keeper_core_health'

const pool = new PublicKey('3m5V1UfeYiFUiMRQxvdZQv6kktUcSCHzbMa4HsVSt2Up')
function valid() {
  const position = Buffer.alloc(144)
  pool.toBuffer().copy(position, 8)
  return [
    { owner: ORCA_WHIRLPOOL_PROGRAM, data: Buffer.alloc(653) },
    { owner: ORCA_WHIRLPOOL_PROGRAM, data: position },
    { owner: SANCTUM_STAKE_POOL_PROGRAM, data: Buffer.alloc(611) },
    { owner: TOKEN_2022_PROGRAM, data: Buffer.alloc(82) },
  ]
}
test('reports an absent position without blaming the live mint or pool', () => {
  const a = valid()
  expect(coreAccountIssues(a, pool)).toEqual([])
  expect(coreAccountIssues([a[0], null, a[2], a[3]], pool)).toEqual(['missing:position'])
})
test('rejects a position in another pool and a mint with the wrong owner', () => {
  const a = valid()
  a[1].data.fill(0)
  a[3].owner = ORCA_WHIRLPOOL_PROGRAM
  expect(coreAccountIssues(a, pool)).toEqual(['invalid:position_pool', 'invalid:mint'])
})
test('a repeated blocked probe stays quiet until its heartbeat', () => {
  expect(shouldReportCoreBlock('', 'missing:position', 0)).toBe(true)
  expect(shouldReportCoreBlock('missing:position', 'missing:position', 60_000)).toBe(false)
  expect(shouldReportCoreBlock('missing:position', 'missing:position', 300_000)).toBe(true)
  expect(shouldReportCoreBlock('missing:position', 'missing:mint', 1)).toBe(true)
})

