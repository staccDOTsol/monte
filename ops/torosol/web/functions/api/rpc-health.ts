// GET /api/rpc/health
// Live per-endpoint Solana Mainnet RPC status, RTT ms, slot, and circuit-breaker state.

import { jsonResponse, probeRpcHealth, type WorkerEnv } from './_shared'

export const onRequestGet: PagesFunction<WorkerEnv> = async ({ env }) => {
  try {
    const report = await probeRpcHealth(env)
    return jsonResponse(report, report.ok ? 200 : 503, {
      'Cache-Control': 'no-store',
    })
  } catch (e: any) {
    return jsonResponse(
      { ok: false, error: e?.message || 'RPC health probe failed' },
      502,
      { 'Cache-Control': 'no-store' },
    )
  }
}

export const onRequestOptions: PagesFunction = async () => jsonResponse({}, 204)

