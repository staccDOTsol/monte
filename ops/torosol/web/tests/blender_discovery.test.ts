import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { PublicKey, Transaction } from '@solana/web3.js'
import { BLENDER_ACCOUNT_DISC, resetBlenderDiscoverCacheForTest } from '../functions/api/blender'
import { ADDR } from '../functions/api/_shared'
import { BLENDER_MAINNET_ACCOUNTS, BLENDER_VAULTS_PROGRAM_ID } from '../src/lib/blenderInteropMath'
import worker, { type Env } from '../src/worker'

const origin = 'https://torosol.fun'
const env = { PUBLIC_ORIGIN: origin } as Env
const ctx = { waitUntil() {} } as unknown as ExecutionContext

function request(path: string, body?: unknown) {
  const init = body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }
  return worker.fetch(new Request(new URL(path, origin), init), env, ctx)
}

function rpc(replies: (method: string, params: any[]) => unknown) {
  spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const { method, params } = JSON.parse(String(init?.body))
    return Response.json({ jsonrpc: '2.0', id: 1, result: replies(method, params) })
  })
}

afterEach(() => {
  mock.restore()
  resetBlenderDiscoverCacheForTest()
})

test('a non-default deposit Blink preserves its vault, decimals and required short NAV accounts', async () => {
  const target = new PublicKey(new Uint8Array(32).fill(12))
  const base = new PublicKey(ADDR.TORO_MINT)
  const quote = new PublicKey(ADDR.USDC_MINT)
  const market = new PublicKey(BLENDER_MAINNET_ACCOUNTS.venueMarket)
  const short = new PublicKey(BLENDER_MAINNET_ACCOUNTS.shortPool)
  const program = new PublicKey(BLENDER_VAULTS_PROGRAM_ID)
  const venue = new PublicKey('9ENg28pf5XrzQb9syLZyb9VWmUT4widnNyR3aaCN43k7')
  const bytes = Buffer.alloc(808)
  bytes.set(BLENDER_ACCOUNT_DISC.BlenderVault)
  for (const [offset, pk] of [
    [64, venue], [96, market], [160, quote], [192, base], [224, base], [256, quote], [320, short],
    [544, new PublicKey(ADDR.TOKEN_PROGRAM)], [608, new PublicKey(ADDR.TOKEN_2022_PROGRAM)],
  ] as const) bytes.set(pk.toBytes(), 8 + offset)
  bytes[8 + 786] = 2
  const data = [bytes.toString('base64'), 'base64']
  const state = { owner: program.toBase58(), data }
  const custody = Buffer.alloc(165)
  custody.set(quote.toBytes(), 0)
  custody.set(target.toBytes(), 32)
  custody[108] = 1
  rpc((method, params) => {
    if (method === 'getProgramAccounts') return params[0] === program.toBase58() ? [{ pubkey: target.toBase58(), account: state }] : []
    if (method === 'getMultipleAccounts') return { value: [{ owner: ADDR.TOKEN_PROGRAM, data: [custody.toString('base64'), 'base64'] }] }
    if (method === 'getAccountInfo') {
      expect(params[0]).toBe(target.toBase58())
      return { value: state }
    }
    if (method === 'getLatestBlockhash') return { value: { blockhash: base.toBase58() } }
    throw new Error(`Unexpected RPC ${method}`)
  })
  const directory = await (await request('/api/blender/discover')).json() as any
  expect(directory.counts.total).toBe(1)
  expect(directory.vaults[0].sharePriceQuote).toBeNull()
  expect(directory.vaults[0].freeCashRatioBps).toBeNull()
  expect(directory.vaults[0].rawAccountData).toBe(data[0])
  const url = new URL(directory.vaults[0].blinkUrl)
  const card = await (await request(url.pathname + url.search + '&minSharesOut=9')).json() as any
  const href = card.links.actions.at(-1).href.replace('{amount}', '1.25')
  expect(new URL(href, origin).searchParams.get('vault')).toBe(target.toBase58())
  const result = await (await request(href, { account: ADDR.OPERATOR })).json() as any
  const ix = Transaction.from(Buffer.from(result.transaction, 'base64')).instructions.at(-1)!
  expect(ix.programId.toBase58()).toBe(program.toBase58())
  expect(ix.keys[1].pubkey.toBase58()).toBe(target.toBase58())
  expect(ix.keys).toHaveLength(17)
  expect(ix.data.readBigUInt64LE(1)).toBe(125n)
  expect(ix.data.readBigUInt64LE(9)).toBe(9n)
  expect(ix.keys[15].pubkey.equals(PublicKey.findProgramAddressSync([Buffer.from('perp_pos'), market.toBuffer(), short.toBuffer()], venue)[0])).toBe(true)
  expect(ix.keys[16].pubkey.equals(PublicKey.findProgramAddressSync([Buffer.from('short_qvault'), short.toBuffer()], program)[0])).toBe(true)
})

test('discovery reports a provider failure and retries before caching a genuinely empty listing', async () => {
  let unavailable = true
  let calls = 0
  rpc((method) => {
    expect(method).toBe('getProgramAccounts')
    calls += 1
    return unavailable ? null : []
  })
  expect((await request('/api/blender/discover')).status).toBe(503)
  unavailable = false
  const fresh = await (await request('/api/blender/discover')).json() as any
  expect(fresh.ok).toBe(true)
  expect(fresh.cached).toBe(false)
  expect(fresh.counts.total).toBe(0)
  const readsAfterSuccess = calls
  const found = await (await request('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'discover_blender', arguments: {} } })).json() as any
  const cached = JSON.parse(found.result.content[0].text)
  expect(cached.cached).toBe(true)
  expect(cached.counts).toEqual(fresh.counts)
  expect(calls).toBe(readsAfterSuccess)
})

test('a malformed address, wrong account owner or wrong discriminator cannot fall through to a default transaction', async () => {
  const bytes = Buffer.alloc(808)
  bytes.set(BLENDER_ACCOUNT_DISC.BlenderVault)
  let owner = ADDR.TOKEN_PROGRAM as string
  const target = BLENDER_MAINNET_ACCOUNTS.vault
  rpc((method) => {
    expect(method).toBe('getAccountInfo')
    return { value: { owner, data: [bytes.toString('base64'), 'base64'] } }
  })
  for (const path of ['/api/blender/vault?vault=x', '/api/actions/deposit?vault=', '/api/actions/short?market=' + target]) {
    expect((await request(path)).status).toBe(400)
  }
  for (const path of ['/api/actions/deposit?vault=' + target, '/api/actions/hedge?market=' + target]) {
    expect((await request(path, { account: ADDR.OPERATOR })).status).toBe(400)
  }
  owner = BLENDER_VAULTS_PROGRAM_ID
  bytes[0] ^= 0xff
  const rejected = await request('/api/actions/deposit?vault=' + target, { account: ADDR.OPERATOR })
  expect(rejected.status).toBe(400)
  expect((await rejected.json() as any).transaction).toBeUndefined()
})

test('the RPC proxy uses the next configured endpoint when the primary denies access', async () => {
  const endpoints: string[] = []
  spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    endpoints.push(String(input))
    return endpoints.length === 1
      ? Response.json({ error: { message: 'Provider blocked' } }, { status: 403 })
      : Response.json({ jsonrpc: '2.0', id: 5, result: { value: { blockhash: 'recent' } } })
  })
  const req = new Request(origin + '/api/rpc', {
    method: 'POST', body: JSON.stringify({ id: 5, jsonrpc: '2.0', method: 'getLatestBlockhash' }),
  })
  const res = await worker.fetch(req, { ...env, RPC_URL: 'https://first.invalid', RPC_URL_FALLBACK: 'https://second.invalid' }, ctx)
  expect(res.status).toBe(200)
  expect((await res.json() as any).result.value.blockhash).toBe('recent')
  expect(endpoints).toEqual(['https://first.invalid', 'https://second.invalid'])
})

