import { PublicKey } from './_sol'
import { HOLOSOL_DEFAULT_WS_URL, fetchHolosolWsTicketUrl, jsonResponse, maybeTriggerHolosolHealthRefresh, resolveWsEndpoints, tripWsEndpoint, type WorkerEnv } from './_shared'
import { classifyPoolKind, decodeMainnetShortPool, decodeMainnetVenueMarket, readBlenderAccount } from './blender'
import { BLENDER_VAULTS_PROGRAM_ID, BLENDER_VENUE_PROGRAM_ID } from '../../src/lib/blenderInteropMath'

type SubKind = 'slot' | 'account' | 'logs'
type UpstreamRequest = { jsonrpc: '2.0'; id: number; method: string; params: unknown[] }
type Pending = { kind: SubKind; resource: string; remove?: number }

/** Limit each connection to its selected accounts. Only normalized public subscriptions reach the provider. */
export function streamProtocol(pool: string, venue: string) {
  const pending = new Map<number, Pending>()
  const active = new Map<number, Pending>()
  function request(raw: string): UpstreamRequest {
    if (raw.length > 2048) throw new Error('Invalid subscription')
    const input = JSON.parse(raw)
    if (input?.jsonrpc !== '2.0' || !Number.isSafeInteger(input.id) || input.id < 0 ||
        pending.has(input.id) || pending.size >= 8) throw new Error('Invalid request ID')
    const params = input.params ?? []
    if (!Array.isArray(params)) throw new Error('Invalid subscription parameters')
    let sub: Pending
    let normalized: unknown[]
    if (input.method === 'slotSubscribe' && params.length === 0) {
      sub = { kind: 'slot', resource: 'slot' }
      normalized = []
    } else if (input.method === 'accountSubscribe' && [pool, venue].includes(params[0]) && params.length <= 2) {
      sub = { kind: 'account', resource: 'account:' + params[0] }
      normalized = [params[0], { encoding: 'base64', commitment: 'confirmed' }]
    } else if (input.method === 'logsSubscribe' && params[0]?.mentions?.length === 1 && params[0].mentions[0] === pool && params.length <= 2) {
      sub = { kind: 'logs', resource: 'logs:' + pool }
      normalized = [{ mentions: [pool] }, { commitment: 'confirmed' }]
    } else {
      const previous = active.get(params[0])
      if (params.length !== 1 || !previous || input.method !== previous.kind + 'Unsubscribe' ||
          [...pending.values()].some(p => p.remove === params[0])) throw new Error('Subscription unavailable')
      sub = { ...previous, remove: params[0] }
      normalized = [params[0]]
    }
    if (sub.remove === undefined && [...pending.values(), ...active.values()].some(p => p.resource === sub.resource)) {
      throw new Error('Already subscribed')
    }
    pending.set(input.id, sub)
    return { jsonrpc: '2.0', id: input.id, method: input.method, params: normalized }
  }
  function response(raw: string): string | null {
    const msg = JSON.parse(raw)
    if (msg?.jsonrpc !== '2.0') return null
    if (msg.id !== undefined) {
      const sub = pending.get(msg.id)
      if (!sub) return null
      pending.delete(msg.id)
      if (msg.error) return JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'Subscription unavailable' } })
      if (sub.remove !== undefined) {
        if (msg.result === true) active.delete(sub.remove)
        if (typeof msg.result !== 'boolean') return null
      } else {
        if (!Number.isSafeInteger(msg.result) || msg.result < 0) return null
        active.set(msg.result, sub)
      }
      return JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: msg.result })
    }
    const sub = active.get(msg.params?.subscription)
    return sub && msg.method === sub.kind + 'Notification' ? raw : null
  }
  return { request, response }
}

export async function blenderStream(req: Request, env: WorkerEnv): Promise<Response> {
  if (req.method !== 'GET' || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return jsonResponse({ error: 'WebSocket upgrade required' }, 426)
  }
  const url = new URL(req.url)
  const origin = req.headers.get('Origin')
  if (origin && origin !== url.origin) return jsonResponse({ error: 'Unexpected origin' }, 403)
  const poolParam = url.searchParams.get('pool')
  const venueParam = url.searchParams.get('venue')
  if (!!poolParam === !!venueParam) return jsonResponse({ error: 'Select one pool or venue' }, 400)
  let logsAccount: string, venue: string
  try {
    const key = new PublicKey((poolParam || venueParam)!)
    logsAccount = key.toBase58()
    if (poolParam) {
      const state = decodeMainnetShortPool(key, await readBlenderAccount(env, key, BLENDER_VAULTS_PROGRAM_ID))
      const kind = classifyPoolKind(state, new PublicKey(BLENDER_VAULTS_PROGRAM_ID))
      if ((kind !== 'short' && kind !== 'long') || state.venueProgram.toBase58() !== BLENDER_VENUE_PROGRAM_ID) throw Error()
      venue = state.venueMarket.toBase58()
    } else {
      const state = decodeMainnetVenueMarket(key, await readBlenderAccount(env, key, BLENDER_VENUE_PROGRAM_ID))
      const [expected] = PublicKey.findProgramAddressSync([
        new TextEncoder().encode('venue_market'), state.baseMint.toBytes(), state.quoteMint.toBytes(),
      ], new PublicKey(BLENDER_VENUE_PROGRAM_ID))
      if (!expected.equals(key)) throw Error()
      venue = logsAccount
    }
  } catch {
    return jsonResponse({ error: 'Selected market could not be verified' }, 400)
  }
  let upstream: WebSocket | undefined
  const holosolTicketWs = await fetchHolosolWsTicketUrl(env)
  if (holosolTicketWs) {
    try {
      const endpoint = holosolTicketWs.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:')
      const result = await fetch(endpoint, { headers: { Upgrade: 'websocket' }, redirect: 'manual', signal: AbortSignal.timeout(5000) })
      if (result.status === 101 && result.webSocket) { upstream = result.webSocket }
      else {
        tripWsEndpoint(HOLOSOL_DEFAULT_WS_URL, `WS HTTP ${result.status}`, result.status)
        await result.body?.cancel()
      }
    } catch (e: any) {
      tripWsEndpoint(HOLOSOL_DEFAULT_WS_URL, e?.message || 'Holosol WS connect failed')
    }
  }
  maybeTriggerHolosolHealthRefresh(env)
  const wsEndpoints = upstream ? [] : resolveWsEndpoints(env)
  for (const wsUrl of wsEndpoints) {
    const endpoint = wsUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:')
    try {
      const result = await fetch(endpoint, { headers: { Upgrade: 'websocket' }, redirect: 'manual', signal: AbortSignal.timeout(5000) })
      if (result.status === 101 && result.webSocket) { upstream = result.webSocket; break }
      tripWsEndpoint(wsUrl, `WS HTTP ${result.status}`, result.status)
      await result.body?.cancel()
    } catch (e: any) {
      tripWsEndpoint(wsUrl, e?.message || 'WS connect failed')
    }
  }
  if (!upstream) return jsonResponse({ error: 'Solana subscription service unavailable' }, 503)
  const provider = upstream
  const pair = new WebSocketPair()
  const [client, server] = Object.values(pair)
  const protocol = streamProtocol(logsAccount, venue)
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    for (const socket of [server, provider]) {
      try { socket.close(1000, 'Stream closed') } catch { /* Already closed. */ }
    }
  }
  server.addEventListener('message', event => {
    if (typeof event.data !== 'string') { close(); return }
    try { provider.send(JSON.stringify(protocol.request(event.data))) }
    catch {
      let id = null
      try { const value = JSON.parse(event.data); if (Number.isSafeInteger(value?.id)) id = value.id } catch {}
      try { server.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid pool subscription' } })) } catch { close() }
    }
  })
  provider.addEventListener('message', event => {
    try {
      if (typeof event.data !== 'string') { close(); return }
      const out = protocol.response(event.data)
      if (out !== null) server.send(out)
    } catch { close() }
  })
  for (const socket of [server, provider]) {
    socket.addEventListener('close', close)
    socket.addEventListener('error', close)
    socket.accept()
  }
  return new Response(null, { status: 101, webSocket: client })
}

