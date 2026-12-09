import { describe, expect, test } from 'bun:test'
import {
  ADDR,
  MONOLITH_BOOTSTRAPPED_ASSETS,
  ORCA_POL_MESH_POOLS,
  LAST_RESORT_DEFAULT_RPC,
  LAST_RESORT_DEFAULT_WS,
  PUBLIC_RPC_RACE_POOL,
  fetchHolosolWsTicketUrl,
  isRpcTripped,
  probeRpcHealth,
  refreshHolosolHealth,
  redactRpcUrl,
  resetRpcCircuitBreakersForTest,
  resolveHealthyRpcEndpoints,
  resolveRpcEndpoints,
  resolveWsEndpoints,
  rpcCall,
  tripRpcEndpoint,
} from '../functions/api/_shared'

describe('Hedged Multi-RPC Race + 120s Circuit-Breaker & 62c8kgj1 Migration', () => {
  test('62c8kgj1 live monolith constants, ProtocolConfig, bootstrapped assets, and 6-edge POL mesh', () => {
    expect(ADDR.TORO_PROTOCOL_PROGRAM).toBe('62c8kgj1MYxCsXqVkxBuTcdKZaBu5rwvkrH1uRpLAiHm')
    expect(ADDR.TORO_PROTOCOL_PROGRAM_DATA).toBe('5unAQ14P36XYearPrS4SMvmcYgGoy34q275RjRKuXkqv')
    expect(ADDR.TORO_PROTOCOL_CONFIG).toBe('3sfxQh1CJWFrxAGY9z5fVkS38xxMArPHq4aFgZQ6rKXs')
    expect(MONOLITH_BOOTSTRAPPED_ASSETS.map((a) => a.mint)).toEqual([
      '8ahJ2D1VBGACB5y6JTenzDitQqMdGfUfUvZ7m4CV2Cnt',
      '84ox7hwf6UuVgLCzJY1rN2zDBhLP56xmSfrw4qiETRJf',
      'HQUDtkKdeQmdkhrLuygvMwu8fHfSqtmQKg5jX9EyAsoG',
    ])
    expect(ORCA_POL_MESH_POOLS.length).toBe(6)
    expect(ORCA_POL_MESH_POOLS.map((p) => p.pool)).toEqual([
      '7freVYQieYQrnQMHDm5SqRPej7NGqmVwaKKdMdZZ1241',
      'Be13HCKWjiLz3VYuQxaPGQz4ENeBFajWRuSDttBtzWh5',
      '5zbquAfKFYgFaPwms69ubxRHdFECfvaYpCxeeNLtdm41',
      'BNezqt3ovFMhGTez7wL17f45U4TVgvEyQ3Ji3GpQY2Hk',
      '39baqrJm3nTpoDbSQeP3P9bTPEgViyRy6TMPnatGCh23',
      '7kdE6fSi31WqA1CFC7oV3PXxemu348L6Jcp9yzqStEaC',
    ])
  })

  test('redacts secret API keys and puts healthy Cloudflare-friendly public pool first', () => {
    resetRpcCircuitBreakersForTest()
    const env = { HELIUS_RPC_URL: 'https://mainnet.helius-rpc.com/?api-key=SUPER_SECRET_123' }
    const eps = resolveRpcEndpoints(env)
    expect(eps[0]).toBe('https://solana-rpc.publicnode.com')
    expect(eps[1]).toBe('https://solana.api.pocket.network')
    expect(redactRpcUrl(env.HELIUS_RPC_URL)).toBe('https://mainnet.helius-rpc.com')
    expect(redactRpcUrl(env.HELIUS_RPC_URL)).not.toContain('SUPER_SECRET_123')

    expect(PUBLIC_RPC_RACE_POOL as readonly string[]).not.toContain(LAST_RESORT_DEFAULT_RPC)
    expect(eps[2]).toBe('https://solana.leorpc.com/?api_key=FREE')
    expect(eps[eps.length - 1]).toBe(LAST_RESORT_DEFAULT_RPC)

    const ws = resolveWsEndpoints(env)
    expect(ws[0]).toBe('wss://solana-rpc.publicnode.com')
    expect(ws[ws.length - 1]).toBe(LAST_RESORT_DEFAULT_WS)
  })

  test('trips 403 endpoint immediately for 120s and serves from healthy race pool without 3x retry', async () => {
    resetRpcCircuitBreakersForTest()
    const callsByUrl = new Map<string, number>()
    const origFetch = globalThis.fetch
    try {
      ;(globalThis as any).fetch = async (input: RequestInfo | URL) => {
        const url = String(input)
        callsByUrl.set(url, (callsByUrl.get(url) ?? 0) + 1)
        if (url.includes('publicnode')) {
          return new Response('Forbidden', { status: 403 })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478840000 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      const slot = await rpcCall<number>({}, 'getSlot', [])
      expect(slot).toBe(478840000)
      expect(callsByUrl.get('https://solana-rpc.publicnode.com')).toBe(1)
      expect(isRpcTripped('https://solana-rpc.publicnode.com')).toBe(true)

      const healthy = resolveHealthyRpcEndpoints({})
      expect(healthy[0]).toBe('https://solana.api.pocket.network')
      expect(healthy).not.toContain('https://solana-rpc.publicnode.com')
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('tripRpcEndpoint excludes endpoint during cooldown window', () => {
    resetRpcCircuitBreakersForTest()
    const dead = 'https://mainnet.helius-rpc.com/?api-key=dead'
    tripRpcEndpoint(dead, 'HTTP 403', 403, 1000)
    expect(isRpcTripped(dead, 60_000)).toBe(true)
    expect(isRpcTripped(dead, 122_000)).toBe(false)
    resetRpcCircuitBreakersForTest()
  })

  test('getProgramAccounts 403 trips GPA cooldown only and keeps endpoint healthy for normal RPC calls', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    try {
      ;(globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const body = JSON.parse(String(init?.body || '{}'))
        if (body.method === 'getProgramAccounts') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', error: { code: -32602, message: 'Indexed requests require a personal token' } }),
            { status: 403, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (url.includes('publicnode')) {
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478844123 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response('Forbidden', { status: 403 })
      }
      await expect(rpcCall({}, 'getProgramAccounts', [ADDR.TORO_PROTOCOL_PROGRAM])).rejects.toThrow()
      expect(isRpcTripped('https://solana-rpc.publicnode.com')).toBe(false)
      const slot = await rpcCall<number>({}, 'getSlot', [])
      expect(slot).toBe(478844123)
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('auto-chunks getMultipleAccounts > 10 keys in parallel and merges results in exact order', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    const chunkSizes: number[] = []
    try {
      ;(globalThis as any).fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'))
        const keys = body.params[0] as string[]
        chunkSizes.push(keys.length)
        if (keys.length > 10) {
          return new Response('A maximum of 10 accounts is allowed', { status: 403 })
        }
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: { context: { slot: 478845000 }, value: keys.map((k) => ({ key: k })) },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      const reqKeys = Array.from({ length: 25 }, (_, i) => `k${i}`)
      const res = await rpcCall<{ context: { slot: number }; value: Array<{ key: string }> }>(
        {},
        'getMultipleAccounts',
        [reqKeys, { encoding: 'base64' }],
      )
      expect(res.context.slot).toBe(478845000)
      expect(res.value.map((v) => v.key)).toEqual(reqKeys)
      expect(chunkSizes.every((n) => n <= 10)).toBe(true)
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('auto-promotes rpc.holosol.xyz HTTP and WSS to #1 primary the instant a leaf is healthy and non-402', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    try {
      // 1. Catching up -> stays unpromoted
      ;(globalThis as any).fetch = async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('rpc.holosol.xyz/health')) {
          return new Response(JSON.stringify({ status: 'ok', leaves: [{ healthy: false, slot: 0, rttMs: 0 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478900001 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      const st1 = await refreshHolosolHealth({}, true)
      expect(st1.leafHealthy).toBe(false)
      expect(st1.autoPromoted).toBe(false)
      expect(resolveRpcEndpoints({})[0]).toBe('https://solana-rpc.publicnode.com')
      expect(resolveWsEndpoints({})[0]).toBe('wss://solana-rpc.publicnode.com')

      // 2. Caught up + HTTP 200 -> auto-promoted to #1 primary HTTP + WSS
      ;(globalThis as any).fetch = async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('rpc.holosol.xyz/health')) {
          return new Response(JSON.stringify({ status: 'ok', leaves: [{ healthy: true, slot: 478900123, rttMs: 12 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478900123 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      const st2 = await refreshHolosolHealth({}, true)
      expect(st2.leafHealthy).toBe(true)
      expect(st2.leafSlot).toBe(478900123)
      expect(st2.autoPromoted).toBe(true)
      expect(resolveRpcEndpoints({})[0]).toBe('https://rpc.holosol.xyz/')
      expect(resolveWsEndpoints({})[0]).toBe('wss://rpc.holosol.xyz/ws')

      const health = await probeRpcHealth({})
      expect(health.holosol.autoPromoted).toBe(true)
      expect(health.holosol.leafSlot).toBe(478900123)
      expect(health.endpoints.some((e) => e.endpoint.includes('mainnet-beta.solana.com'))).toBe(false)
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('keeps non-default pool active when holosol leaf is healthy but returns HTTP 402 without API key', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    try {
      ;(globalThis as any).fetch = async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('rpc.holosol.xyz/health')) {
          return new Response(JSON.stringify({ status: 'ok', leaves: [{ healthy: true, slot: 478900555, rttMs: 9 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.includes('rpc.holosol.xyz')) {
          return new Response('Payment Required', { status: 402 })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478900555 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      const st = await refreshHolosolHealth({}, true)
      expect(st.leafHealthy).toBe(true)
      expect(st.autoPromoted).toBe(false)
      expect(st.mode).toBe('x402-payment-required')
      expect(resolveRpcEndpoints({})[0]).toBe('https://solana-rpc.publicnode.com')
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('sends Authorization Bearer header (never query param) to Holosol, fetches WS ticket, and never leaks HOLOSOL_API_KEY', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    const seenAuthHeaders: string[] = []
    const seenUrls: string[] = []
    const secretToken = 'holosol_secret_test_token_xyz987'
    const env = { HOLOSOL_API_KEY: secretToken }
    try {
      ;(globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        seenUrls.push(url)
        const headers = (init?.headers || {}) as Record<string, string>
        const auth = headers['Authorization'] || headers['authorization'] || ''
        if (auth) seenAuthHeaders.push(auth)
        if (url.includes('rpc.holosol.xyz/health')) {
          return new Response(JSON.stringify({ status: 'ok', leaves: [{ healthy: true, slot: 478873500, rttMs: 5 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.includes('rpc.holosol.xyz/x402/ws-ticket')) {
          expect(auth).toBe(`Bearer ${secretToken}`)
          return new Response(JSON.stringify({ ticket: 'ws_tkt_12345' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url === 'https://rpc.holosol.xyz/') {
          expect(auth).toBe(`Bearer ${secretToken}`)
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478873501 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Holosol-Plane': 'plane1-leaf' },
          })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478873500 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const health = await probeRpcHealth(env)
      expect(health.holosol.authConfigured).toBe(true)
      expect(health.holosol.leafHealthy).toBe(true)
      expect(health.holosol.autoPromoted).toBe(true)
      expect(health.holosol.plane).toBe('plane1-leaf')
      expect(health.wsEndpoints[0]).toBe('wss://rpc.holosol.xyz/ws')
      expect(JSON.stringify(health)).not.toContain(secretToken)
      expect(seenUrls.some((u) => u.includes(secretToken))).toBe(false)
      expect(seenAuthHeaders.includes(`Bearer ${secretToken}`)).toBe(true)

      const slot = await rpcCall<number>(env, 'getSlot', [])
      expect(slot).toBe(478873501)

      const ticketUrl = await fetchHolosolWsTicketUrl(env)
      expect(ticketUrl).toBe('wss://rpc.holosol.xyz/ws?ticket=ws_tkt_12345')
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('fails over to publicnode immediately on HTTP 402 from Holosol and demotes autoPromoted', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    const env = { HOLOSOL_API_KEY: 'expired_token' }
    let holosolCalls = 0
    try {
      ;(globalThis as any).fetch = async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('rpc.holosol.xyz/health')) {
          return new Response(JSON.stringify({ status: 'ok', leaves: [{ healthy: true, slot: 478873600, rttMs: 5 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url === 'https://rpc.holosol.xyz/') {
          holosolCalls += 1
          // First probe succeeds, second live call returns 402 (credits exhausted)
          if (holosolCalls === 1) {
            return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478873600 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          }
          return new Response('Payment Required', { status: 402 })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478873602 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      const st = await refreshHolosolHealth(env, true)
      expect(st.autoPromoted).toBe(true)
      const slot = await rpcCall<number>(env, 'getSlot', [])
      expect(slot).toBe(478873602)
      expect(isRpcTripped('https://rpc.holosol.xyz/')).toBe(true)
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('probeRpcHealth never reports stale holosol.autoPromoted=true if the live endpoint probe returns HTTP 402', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    const env = { HOLOSOL_API_KEY: 'rotated_token' }
    let holosolRpcCalls = 0
    try {
      ;(globalThis as any).fetch = async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('rpc.holosol.xyz/health')) {
          return new Response(JSON.stringify({ status: 'ok', leaves: [{ healthy: true, slot: 478882000, rttMs: 4 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url === 'https://rpc.holosol.xyz/') {
          holosolRpcCalls += 1
          if (holosolRpcCalls === 1) {
            return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478882000 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json', 'X-Holosol-Plane': 'plane1-leaf' },
            })
          }
          return new Response('Payment Required', { status: 402 })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478882001 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      const health = await probeRpcHealth(env)
      const holoEp = health.endpoints.find((e) => e.endpoint === 'https://rpc.holosol.xyz')
      expect(holoEp?.httpStatus).toBe(402)
      expect(health.holosol.autoPromoted).toBe(false)
      expect(health.holosol.mode).toBe('x402-payment-required')
      expect(health.wsEndpoints[0]).toBe('wss://solana-rpc.publicnode.com')
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })

  test('retries alternate comma-separated Holosol replica Bearer token on HTTP 402 for HTTP RPC, health, and WS ticket without leaking tokens', async () => {
    resetRpcCircuitBreakersForTest()
    const origFetch = globalThis.fetch
    const tokA = 'replica_a_secret_111'
    const tokB = 'replica_b_secret_222'
    const env = { HOLOSOL_API_KEY: `${tokA},${tokB}` }
    const attemptedAuth: string[] = []
    try {
      ;(globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const headers = (init?.headers || {}) as Record<string, string>
        const auth = headers['Authorization'] || headers['authorization'] || ''
        if (auth) attemptedAuth.push(auth)
        if (url.includes('rpc.holosol.xyz/health')) {
          return new Response(JSON.stringify({ status: 'ok', leaves: [{ healthy: true, slot: 478886000, rttMs: 4 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        if (url.includes('rpc.holosol.xyz/x402/ws-ticket')) {
          if (auth === `Bearer ${tokA}`) return new Response('Payment Required', { status: 402 })
          if (auth === `Bearer ${tokB}`) {
            return new Response(JSON.stringify({ ticket: 'replica_b_ticket_ok' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          }
          return new Response('Payment Required', { status: 402 })
        }
        if (url === 'https://rpc.holosol.xyz/') {
          if (auth === `Bearer ${tokA}`) return new Response('Payment Required', { status: 402 })
          if (auth === `Bearer ${tokB}`) {
            return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478886010 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json', 'X-Holosol-Plane': 'plane1-leaf' },
            })
          }
          return new Response('Payment Required', { status: 402 })
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 478886005 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const health = await probeRpcHealth(env)
      expect(health.holosol.authConfigured).toBe(true)
      expect(health.holosol.autoPromoted).toBe(true)
      expect(health.holosol.plane).toBe('plane1-leaf')
      expect(JSON.stringify(health)).not.toContain(tokA)
      expect(JSON.stringify(health)).not.toContain(tokB)

      const slot = await rpcCall<number>(env, 'getSlot', [])
      expect(slot).toBe(478886010)

      const wsTicket = await fetchHolosolWsTicketUrl(env)
      expect(wsTicket).toBe('wss://rpc.holosol.xyz/ws?ticket=replica_b_ticket_ok')
      expect(attemptedAuth.includes(`Bearer ${tokA}`)).toBe(true)
      expect(attemptedAuth.includes(`Bearer ${tokB}`)).toBe(true)
    } finally {
      globalThis.fetch = origFetch
      resetRpcCircuitBreakersForTest()
    }
  })
})

