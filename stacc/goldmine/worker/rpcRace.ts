/**
 * Multi-RPC Hedged Race, 401/402/403/429/4402 Circuit-Breaker Pool, and Auto-Promoting
 * `https://rpc.holosol.xyz/` x402 v2 Multi-Replica Health & WS-Ticket Client for Cloudflare Workers.
 *
 * Strategy:
 * 1. Primary fallback pool: `solana-rpc.publicnode.com`, `solana.api.pocket.network`,
 *    `solana.leorpc.com/?api_key=FREE`. `api.mainnet-beta.solana.com` is excluded from the
 *    top-2 hedged race and retained strictly as an absolute last-resort fallback.
 * 2. Supports both single and comma-separated multi-replica `env.HOLOSOL_API_KEY` tokens
 *    (so unsynced DNS replicas at `rpc.holosol.xyz` automatically retry the alternate
 *    replica Bearer token in-flight on HTTP 402 before tripping the circuit breaker).
 *    Never logs, returns, or embeds `HOLOSOL_API_KEY` or WS tickets.
 * 3. Checks `https://rpc.holosol.xyz/health` (cached 30s per isolate, 2s timeout).
 *    When a leaf is healthy (`slot > 0`), verifies live `POST https://rpc.holosol.xyz/`
 *    `getSlot` with `Authorization: Bearer`, records `X-Holosol-Plane`, and promotes
 *    Holosol to #1 primary RPC.
 * 4. For `GET /api/ws`, mints a one-time WS ticket via `POST https://rpc.holosol.xyz/x402/ws-ticket`
 *    with `Authorization: Bearer` -> `wss://rpc.holosol.xyz/ws?ticket=...`, retrying
 *    alternate replica tokens on HTTP 402/401, with clean failover on 402/4402/error to
 *    `wss://solana-rpc.publicnode.com/`.
 * 5. Hedged race: fires endpoint #1 immediately; if primary rejects early, fires secondary
 *    immediately with zero wait, otherwise launches endpoint #2 after hedge delay and
 *    resolves with the first success, aborting the loser.
 */

export const PRIMARY_MAINNET_RPC_POOL: readonly string[] = [
  'https://solana-rpc.publicnode.com',
  'https://solana.api.pocket.network',
  'https://solana.leorpc.com/?api_key=FREE',
] as const;

export const LAST_RESORT_RPC_URL = 'https://api.mainnet-beta.solana.com';
export const DEFAULT_MAINNET_RPC_POOL: readonly string[] = [
  ...PRIMARY_MAINNET_RPC_POOL,
  LAST_RESORT_RPC_URL,
] as const;

export const HOLOSOL_HEALTH_URL = 'https://rpc.holosol.xyz/health';
export const HOLOSOL_DEFAULT_RPC_URL = 'https://rpc.holosol.xyz/';
export const HOLOSOL_WS_TICKET_URL = 'https://rpc.holosol.xyz/x402/ws-ticket';
export const HOLOSOL_DEFAULT_WS_URL = 'wss://rpc.holosol.xyz/ws';
export const PRIMARY_UPSTREAM_WS_URL = 'wss://solana-rpc.publicnode.com/';

export interface HolosolEnvConfig {
  readonly SOLANA_RPC_URL?: string;
  readonly HOLOSOL_RPC_URL?: string;
  readonly HOLOSOL_WS_URL?: string;
  readonly HOLOSOL_API_KEY?: string;
}

export interface HolosolStatus {
  readonly healthUrl: string;
  readonly leafHealthy: boolean;
  readonly leafSlot: number;
  readonly authConfigured: boolean;
  readonly autoPromoted: boolean;
  readonly plane: string | null;
  readonly mode:
    | 'promoted-primary'
    | 'catching-up'
    | 'healthy-awaiting-key-or-x402'
    | 'auth-402-fallback'
    | 'unreachable';
  readonly checkedAt: string;
}

export const ALLOWED_PROXY_RPC_METHODS = new Set<string>([
  'getSlot',
  'getLatestBlockhash',
  'getAccountInfo',
  'getMultipleAccounts',
  'getTokenAccountsByOwner',
  'getTokenAccountBalance',
  'getTokenSupply',
  'getBalance',
  'getSignatureStatuses',
  'getTransaction',
  'getFeeForMessage',
  'getMinimumBalanceForRentExemption',
  'getEpochInfo',
  'getBlockHeight',
  'getHealth',
  'getVersion',
  'isBlockhashValid',
  'simulateTransaction',
  'sendTransaction',
]);

const COOLDOWN_MS = 120_000;
const HEDGE_DELAY_MS = 120;
const HOLOSOL_HEDGE_DELAY_MS = 500;
const HOLOSOL_CACHE_TTL_MS = 30_000;

interface EndpointCircuit {
  trippedUntil: number;
  lastError: string | null;
  lastRttMs: number | null;
  lastOkAt: number | null;
}

const circuits = new Map<string, EndpointCircuit>();
let preferredHolosolTokenIdx = 0;

let holosolCache: {
  status: HolosolStatus;
  fetchedAtMs: number;
  inFlight: Promise<HolosolStatus> | null;
} = {
  status: {
    healthUrl: HOLOSOL_HEALTH_URL,
    leafHealthy: false,
    leafSlot: 0,
    authConfigured: false,
    autoPromoted: false,
    plane: null,
    mode: 'catching-up',
    checkedAt: new Date(0).toISOString(),
  },
  fetchedAtMs: 0,
  inFlight: null,
};

function getCircuit(url: string): EndpointCircuit {
  let c = circuits.get(url);
  if (!c) {
    c = { trippedUntil: 0, lastError: null, lastRttMs: null, lastOkAt: null };
    circuits.set(url, c);
  }
  return c;
}

function isTripped(url: string, now: number): boolean {
  return getCircuit(url).trippedUntil > now;
}

function tripEndpoint(url: string, reason: string, now: number): void {
  const c = getCircuit(url);
  c.trippedUntil = now + COOLDOWN_MS;
  c.lastError = reason;
  if (isHolosolUrl(url)) {
    holosolCache.status = {
      ...holosolCache.status,
      autoPromoted: false,
      plane: null,
      mode: holosolCache.status.authConfigured ? 'auth-402-fallback' : 'healthy-awaiting-key-or-x402', // gitleaks:allow
    };
  }
}

function markOk(url: string, rttMs: number, now: number): void {
  const c = getCircuit(url);
  c.trippedUntil = 0;
  c.lastError = null;
  c.lastRttMs = rttMs;
  c.lastOkAt = now;
}

function isRateLimitOrBlockedRpcError(code: number | undefined, message: string): boolean {
  const lower = message.toLowerCase();
  return (
    code === 429 ||
    code === 403 ||
    code === 402 ||
    code === 401 ||
    code === -32005 ||
    code === -32016 ||
    lower.includes('too many') ||
    lower.includes('rate limit') ||
    lower.includes('429') ||
    lower.includes('403') ||
    lower.includes('402') ||
    lower.includes('payment required') ||
    lower.includes('forbidden') ||
    lower.includes('unauthorized') ||
    lower.includes('api key')
  );
}

export function isHolosolUrl(url: string): boolean {
  return url.includes('holosol.xyz');
}

export function resolveHolosolHttpUrl(env?: HolosolEnvConfig): string {
  const explicit = env?.HOLOSOL_RPC_URL?.trim();
  return explicit && explicit.length > 0 ? explicit : HOLOSOL_DEFAULT_RPC_URL;
}

export function resolveHolosolWsUrl(env?: HolosolEnvConfig): string {
  const explicit = env?.HOLOSOL_WS_URL?.trim();
  return explicit && explicit.length > 0 ? explicit : HOLOSOL_DEFAULT_WS_URL;
}

export function getHolosolTokens(env?: HolosolEnvConfig): readonly string[] {
  const raw = env?.HOLOSOL_API_KEY?.trim();
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const clean = part.trim();
    if (clean.length > 0 && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function getOrderedTokenIndices(tokens: readonly string[]): number[] {
  if (tokens.length === 0) return [];
  if (tokens.length === 1) return [0];
  const start = preferredHolosolTokenIdx % tokens.length;
  const order: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    order.push((start + i) % tokens.length);
  }
  return order;
}

function buildRpcHeadersWithToken(url: string, token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token && isHolosolUrl(url)) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export function buildRpcHeaders(url: string, env?: HolosolEnvConfig): Record<string, string> {
  const tokens = getHolosolTokens(env);
  const token =
    tokens.length > 0 ? tokens[preferredHolosolTokenIdx % tokens.length] : undefined;
  return buildRpcHeadersWithToken(url, token);
}

export function hasInitializedHolosolCache(): boolean {
  return holosolCache.fetchedAtMs > 0;
}

export function tripHolosolOnWsClose(env: HolosolEnvConfig | undefined, code: number): void {
  if (code === 4402 || code === 4002 || code === 4001) {
    tripEndpoint(resolveHolosolHttpUrl(env), `WS ${code}`, Date.now());
  }
}

export interface HolosolWsCandidate {
  readonly httpUrl: string;
  readonly headers: Record<string, string>;
  readonly isHolosol: true;
}

/**
 * Mints a short-lived Holosol x402 v2 WebSocket session ticket via
 * `POST https://rpc.holosol.xyz/x402/ws-ticket` using server-side
 * `Authorization: Bearer`, retrying alternate replica tokens on HTTP 402/401.
 * Never logs or exposes any key or ticket.
 */
export async function mintHolosolWsTicket(
  env?: HolosolEnvConfig,
  timeoutMs = 2000,
): Promise<{ readonly wsUrl: string; readonly httpUrl: string; readonly tokenIdx: number } | null> {
  const tokens = getHolosolTokens(env);
  if (tokens.length === 0) return null;

  const rpcUrl = resolveHolosolHttpUrl(env);
  if (isTripped(rpcUrl, Date.now())) return null;

  const order = getOrderedTokenIndices(tokens);
  let lastAuthStatus = 0;

  for (let attempt = 0; attempt < order.length; attempt++) {
    const idx = order[attempt]!;
    const key = tokens[idx]!;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(HOLOSOL_WS_TICKET_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: '{}',
        signal: ctrl.signal,
      });

      if (res.status === 401 || res.status === 402) {
        lastAuthStatus = res.status;
        continue;
      }
      if (res.status === 403 || res.status === 429 || res.status >= 500) {
        tripEndpoint(rpcUrl, `WS ticket HTTP ${res.status}`, Date.now());
        return null;
      }
      if (!res.ok) return null;

      const data = (await res.json()) as {
        readonly ticket?: string;
        readonly wsUrl?: string;
        readonly ws_url?: string;
      };

      const ticket = typeof data.ticket === 'string' ? data.ticket.trim() : '';
      let wsUrl = '';
      if (ticket.length > 0) {
        const base = resolveHolosolWsUrl(env);
        const sep = base.includes('?') ? '&' : '?';
        wsUrl = `${base}${sep}ticket=${encodeURIComponent(ticket)}`;
      } else {
        const candidate = (data.wsUrl ?? data.ws_url ?? '').trim();
        if (candidate.startsWith('wss://') || candidate.startsWith('ws://')) {
          try {
            const parsed = new URL(candidate);
            if (parsed.hostname.endsWith('holosol.xyz')) {
              wsUrl = candidate;
            }
          } catch {
            wsUrl = '';
          }
        }
      }

      if (!wsUrl) continue;
      preferredHolosolTokenIdx = idx;
      const httpUrl = wsUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
      return { wsUrl, httpUrl, tokenIdx: idx };
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  if (lastAuthStatus === 401 || lastAuthStatus === 402) {
    tripEndpoint(rpcUrl, `WS ticket HTTP ${lastAuthStatus}`, Date.now());
  }
  return null;
}

/**
 * Builds ordered Holosol WebSocket upgrade candidates:
 * 1. Ticketed `wss://rpc.holosol.xyz/ws?ticket=...` from `POST /x402/ws-ticket`
 * 2. Direct `wss://rpc.holosol.xyz/ws` with `Authorization: Bearer` per replica token
 *    in case DNS flips replicas between ticket mint and WS upgrade.
 */
export async function buildHolosolWsCandidates(
  env?: HolosolEnvConfig,
  timeoutMs = 2000,
): Promise<readonly HolosolWsCandidate[]> {
  const tokens = getHolosolTokens(env);
  if (tokens.length === 0) return [];
  const rpcUrl = resolveHolosolHttpUrl(env);
  if (isTripped(rpcUrl, Date.now())) return [];

  const out: HolosolWsCandidate[] = [];
  const ticketed = await mintHolosolWsTicket(env, timeoutMs);
  if (ticketed) {
    out.push({
      httpUrl: ticketed.httpUrl,
      headers: { Upgrade: 'websocket' },
      isHolosol: true,
    });
  }

  const baseHttp = resolveHolosolWsUrl(env).replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
  for (const idx of getOrderedTokenIndices(tokens)) {
    out.push({
      httpUrl: baseHttp,
      headers: {
        Upgrade: 'websocket',
        Authorization: `Bearer ${tokens[idx]!}`,
      },
      isHolosol: true,
    });
  }
  return out;
}

async function fetchHolosolStatusLive(env?: HolosolEnvConfig): Promise<HolosolStatus> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  const checkedAt = new Date().toISOString();
  const tokens = getHolosolTokens(env);
  const authConfigured = tokens.length > 0;
  try {
    const res = await fetch(HOLOSOL_HEALTH_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return {
        healthUrl: HOLOSOL_HEALTH_URL,
        leafHealthy: false,
        leafSlot: 0,
        authConfigured,
        autoPromoted: false,
        plane: null,
        mode: 'unreachable',
        checkedAt,
      };
    }
    const body = (await res.json()) as {
      readonly leaves?: readonly { readonly healthy?: boolean; readonly slot?: number }[];
    };
    const leaves = Array.isArray(body.leaves) ? body.leaves : [];
    const leafSlot = leaves.reduce((max, l) => {
      const s = Number(l?.slot ?? 0);
      return Number.isFinite(s) && s > max ? s : max;
    }, 0);
    const leafHealthy = leaves.some((l) => Boolean(l?.healthy) && Number(l?.slot ?? 0) > 0);

    if (!leafHealthy || leafSlot <= 0) {
      return {
        healthUrl: HOLOSOL_HEALTH_URL,
        leafHealthy: false,
        leafSlot,
        authConfigured,
        autoPromoted: false,
        plane: null,
        mode: 'catching-up',
        checkedAt,
      };
    }

    // Verify live HTTP 200 on getSlot (trying every configured replica Bearer token on 402/401)
    // and capture non-secret X-Holosol-Plane before promoting Holosol to #1 primary.
    const rpcUrl = resolveHolosolHttpUrl(env);
    const tryOrder = tokens.length > 0 ? getOrderedTokenIndices(tokens) : [-1];
    let lastStatus = 0;

    for (const idx of tryOrder) {
      const token = idx >= 0 ? tokens[idx] : undefined;
      const probeCtrl = new AbortController();
      const probeTimer = setTimeout(() => probeCtrl.abort(), 2000);
      const t0 = Date.now();
      try {
        const probeRes = await fetch(rpcUrl, {
          method: 'POST',
          headers: buildRpcHeadersWithToken(rpcUrl, token),
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getSlot',
            params: [{ commitment: 'processed' }],
          }),
          signal: probeCtrl.signal,
        });
        const rttMs = Date.now() - t0;
        lastStatus = probeRes.status;

        if (probeRes.ok) {
          const probeJson = (await probeRes.json()) as { result?: number; error?: unknown };
          if (typeof probeJson.result === 'number' && !probeJson.error) {
            const plane =
              probeRes.headers.get('X-Holosol-Plane') ||
              probeRes.headers.get('x-holosol-plane') ||
              'plane1-leaf';
            if (idx >= 0) preferredHolosolTokenIdx = idx;
            markOk(rpcUrl, rttMs, Date.now());
            return {
              healthUrl: HOLOSOL_HEALTH_URL,
              leafHealthy: true,
              leafSlot: Math.max(leafSlot, probeJson.result),
              authConfigured,
              autoPromoted: true,
              plane,
              mode: 'promoted-primary',
              checkedAt,
            };
          }
        }

        if (probeRes.status !== 402 && probeRes.status !== 401) {
          break;
        }
      } catch {
        // Try next replica token if available
      } finally {
        clearTimeout(probeTimer);
      }
    }

    if (lastStatus === 402 || lastStatus === 401 || lastStatus === 403) {
      tripEndpoint(rpcUrl, `HTTP ${lastStatus}`, Date.now());
    }

    return {
      healthUrl: HOLOSOL_HEALTH_URL,
      leafHealthy: true,
      leafSlot,
      authConfigured,
      autoPromoted: false,
      plane: null,
      mode: authConfigured ? 'auth-402-fallback' : 'healthy-awaiting-key-or-x402', // gitleaks:allow
      checkedAt,
    };
  } catch {
    return {
      healthUrl: HOLOSOL_HEALTH_URL,
      leafHealthy: false,
      leafSlot: 0,
      authConfigured,
      autoPromoted: false,
      plane: null,
      mode: 'unreachable',
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Returns cached 30s holosol status without blocking regular RPC requests.
 * Triggers non-blocking background refresh when stale.
 */
export function getHolosolStatusNonBlocking(
  env?: HolosolEnvConfig,
  waitUntil?: (p: Promise<unknown>) => void,
): HolosolStatus {
  const now = Date.now();
  const authConfigured = getHolosolTokens(env).length > 0;
  const authChanged =
    holosolCache.fetchedAtMs > 0 && holosolCache.status.authConfigured !== authConfigured;
  if (
    (now - holosolCache.fetchedAtMs >= HOLOSOL_CACHE_TTL_MS || authChanged) &&
    !holosolCache.inFlight
  ) {
    const p = fetchHolosolStatusLive(env)
      .then((next) => {
        holosolCache.status = next;
        holosolCache.fetchedAtMs = Date.now();
        return next;
      })
      .finally(() => {
        holosolCache.inFlight = null;
      });
    holosolCache.inFlight = p;
    if (waitUntil) waitUntil(p);
  }
  const rpcUrl = resolveHolosolHttpUrl(env);
  if (holosolCache.status.autoPromoted && isTripped(rpcUrl, now)) {
    return {
      ...holosolCache.status,
      authConfigured,
      autoPromoted: false,
      plane: null,
      mode: authConfigured ? 'auth-402-fallback' : 'healthy-awaiting-key-or-x402', // gitleaks:allow
    };
  }
  return holosolCache.fetchedAtMs > 0
    ? holosolCache.status
    : { ...holosolCache.status, authConfigured };
}

/** Awaits fresh holosol status (cached 30s unless forceRefresh) for health, cold RPC, and WS. */
export async function getHolosolStatusFresh(
  env?: HolosolEnvConfig,
  forceRefresh = false,
): Promise<HolosolStatus> {
  const now = Date.now();
  const authConfigured = getHolosolTokens(env).length > 0;
  const authChanged =
    holosolCache.fetchedAtMs > 0 && holosolCache.status.authConfigured !== authConfigured;
  if (
    !forceRefresh &&
    !authChanged &&
    now - holosolCache.fetchedAtMs < HOLOSOL_CACHE_TTL_MS &&
    holosolCache.fetchedAtMs > 0
  ) {
    const rpcUrl = resolveHolosolHttpUrl(env);
    if (holosolCache.status.autoPromoted && isTripped(rpcUrl, now)) {
      return {
        ...holosolCache.status,
        authConfigured,
        autoPromoted: false,
        plane: null,
        mode: authConfigured ? 'auth-402-fallback' : 'healthy-awaiting-key-or-x402', // gitleaks:allow
      };
    }
    return holosolCache.status;
  }
  if (!holosolCache.inFlight || forceRefresh) {
    const p = fetchHolosolStatusLive(env)
      .then((next) => {
        holosolCache.status = next;
        holosolCache.fetchedAtMs = Date.now();
        return next;
      })
      .finally(() => {
        if (holosolCache.inFlight === p) holosolCache.inFlight = null;
      });
    holosolCache.inFlight = p;
    return p;
  }
  return holosolCache.inFlight;
}

/**
 * Builds active RPC pool:
 * - #1 `https://rpc.holosol.xyz/` whenever holosol autoPromoted === true
 * - Optional `env.SOLANA_RPC_URL` if configured
 * - Primary non-default pool (`publicnode`, `pocket`, `leorpc`)
 * - `api.mainnet-beta.solana.com` is NOT in the primary race pool; only used as absolute last resort.
 */
export function buildRpcPool(
  env?: HolosolEnvConfig | string | null,
  waitUntil?: (p: Promise<unknown>) => void,
): readonly string[] {
  const cfg: HolosolEnvConfig =
    typeof env === 'string' ? { SOLANA_RPC_URL: env } : (env ?? {});
  const holosol = getHolosolStatusNonBlocking(cfg, waitUntil);
  const out: string[] = [];
  const pushUnique = (u?: string | null) => {
    const clean = u?.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };

  const hsUrl = resolveHolosolHttpUrl(cfg);
  if (holosol.autoPromoted && !isTripped(hsUrl, Date.now())) {
    pushUnique(hsUrl);
  }
  pushUnique(cfg.SOLANA_RPC_URL);
  for (const url of PRIMARY_MAINNET_RPC_POOL) {
    pushUnique(url);
  }
  return out;
}

export function redactRpcLabel(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname;
  } catch {
    return 'rpc';
  }
}

interface SingleRpcOutcome<T> {
  readonly result: T;
  readonly rpc: string;
  readonly rttMs: number;
  readonly plane: string | null;
}

async function callSingleRpc<T>(
  url: string,
  method: string,
  params: unknown[],
  timeoutMs: number,
  env?: HolosolEnvConfig,
  externalSignal?: AbortSignal,
): Promise<SingleRpcOutcome<T>> {
  const isHs = isHolosolUrl(url);
  const tokens = isHs ? getHolosolTokens(env) : [];
  const tryOrder = isHs && tokens.length > 0 ? getOrderedTokenIndices(tokens) : [-1];
  const bodyStr = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });

  let lastErr: Error = new Error(`${redactRpcLabel(url)} failed`);

  for (let a = 0; a < tryOrder.length; a++) {
    const idx = tryOrder[a]!;
    const token = idx >= 0 ? tokens[idx] : undefined;
    const hasMoreTokens = isHs && a + 1 < tryOrder.length;

    const ctrl = new AbortController();
    const onExternalAbort = () => ctrl.abort();
    if (externalSignal) {
      if (externalSignal.aborted) ctrl.abort();
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildRpcHeadersWithToken(url, token),
        body: bodyStr,
        signal: ctrl.signal,
      });
      const rttMs = Date.now() - t0;
      const now = Date.now();

      if ((res.status === 401 || res.status === 402) && hasMoreTokens) {
        lastErr = new Error(`${redactRpcLabel(url)} HTTP ${res.status}`);
        continue;
      }

      if (
        res.status === 401 ||
        res.status === 402 ||
        res.status === 403 ||
        res.status === 429 ||
        res.status >= 500
      ) {
        const reason = `HTTP ${res.status}`;
        tripEndpoint(url, reason, now);
        throw new Error(`${redactRpcLabel(url)} ${reason}`);
      }
      if (!res.ok) {
        throw new Error(`${redactRpcLabel(url)} HTTP ${res.status}`);
      }

      const plane = isHs
        ? res.headers.get('X-Holosol-Plane') || res.headers.get('x-holosol-plane') || 'plane1-leaf'
        : null;

      const payload = (await res.json()) as {
        result?: T;
        error?: { code?: number; message?: string };
      };
      if (payload.error) {
        const msg = payload.error.message ?? 'RPC error';
        if (isRateLimitOrBlockedRpcError(payload.error.code, msg)) {
          if (hasMoreTokens && (payload.error.code === 402 || payload.error.code === 401)) {
            lastErr = new Error(`${redactRpcLabel(url)} RPC ${payload.error.code}: ${msg}`);
            continue;
          }
          tripEndpoint(url, `RPC ${payload.error.code ?? ''}: ${msg}`, now);
        }
        throw new Error(`${redactRpcLabel(url)} RPC ${payload.error.code ?? ''}: ${msg}`);
      }
      if (payload.result === undefined) {
        throw new Error(`${redactRpcLabel(url)} empty result`);
      }
      if (isHs && idx >= 0) preferredHolosolTokenIdx = idx;
      markOk(url, rttMs, now);
      if (plane && isHs && holosolCache.status.autoPromoted) {
        holosolCache.status = { ...holosolCache.status, plane };
      }
      return { result: payload.result, rpc: url, rttMs, plane };
    } catch (err) {
      if (externalSignal?.aborted) {
        throw new Error('aborted');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  tripEndpoint(url, lastErr.message, Date.now());
  throw lastErr;
}

/**
 * Direct Holosol-only JSON-RPC call using server-side multi-replica Bearer tokens
 * (for indexer methods like `getProgramAccounts` that must never fall back to `publicnode.com`).
 * Retries alternate replica tokens on HTTP 401/402 without poisoning global Plane-1 circuits
 * on method-specific RPC errors.
 */
export async function callHolosolRpcDirect<T>(
  method: string,
  params: unknown[],
  timeoutMs = 4500,
  env?: HolosolEnvConfig,
): Promise<{ readonly result: T; readonly rpc: string; readonly rttMs: number; readonly plane: string | null }> {
  const url = resolveHolosolHttpUrl(env);
  const tokens = getHolosolTokens(env);
  if (tokens.length === 0) {
    throw new Error('Holosol API key not configured');
  }
  if (isTripped(url, Date.now())) {
    throw new Error('Holosol circuit breaker active');
  }

  const tryOrder = getOrderedTokenIndices(tokens);
  const bodyStr = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  let lastErr: Error = new Error(`${redactRpcLabel(url)} direct RPC failed`);

  for (let a = 0; a < tryOrder.length; a++) {
    const idx = tryOrder[a]!;
    const token = tokens[idx]!;
    const hasMoreTokens = a + 1 < tryOrder.length;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: buildRpcHeadersWithToken(url, token),
        body: bodyStr,
        signal: ctrl.signal,
      });
      const rttMs = Date.now() - t0;

      if ((res.status === 401 || res.status === 402) && hasMoreTokens) {
        lastErr = new Error(`${redactRpcLabel(url)} HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) {
        throw new Error(`${redactRpcLabel(url)} HTTP ${res.status}`);
      }

      const plane =
        res.headers.get('X-Holosol-Plane') || res.headers.get('x-holosol-plane') || 'plane2-indexer';
      const payload = (await res.json()) as {
        result?: T;
        error?: { code?: number; message?: string };
      };
      if (payload.error) {
        const msg = payload.error.message ?? 'RPC error';
        if (hasMoreTokens && (payload.error.code === 401 || payload.error.code === 402)) {
          lastErr = new Error(`${redactRpcLabel(url)} RPC ${payload.error.code}: ${msg}`);
          continue;
        }
        throw new Error(`${redactRpcLabel(url)} RPC ${payload.error.code ?? ''}: ${msg}`);
      }
      if (payload.result === undefined) {
        throw new Error(`${redactRpcLabel(url)} empty result`);
      }
      preferredHolosolTokenIdx = idx;
      return { result: payload.result, rpc: url, rttMs, plane };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (!hasMoreTokens) throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr;
}

/**
 * Hedged race across primary healthy non-default endpoints (`api.mainnet-beta.solana.com`
 * is excluded from the top-2 hedged race and only tried as absolute last resort if every
 * primary endpoint fails).
 */
export async function rpcRaceCall<T>(
  rpcs: readonly string[],
  method: string,
  params: unknown[],
  timeoutMs = 3200,
  env?: HolosolEnvConfig,
): Promise<{ readonly result: T; readonly rpc: string; readonly rttMs: number; readonly plane: string | null }> {
  const now = Date.now();
  const primaryOnly = rpcs.filter((u) => u !== LAST_RESORT_RPC_URL);
  const healthy = primaryOnly
    .filter((u) => !isTripped(u, now))
    .sort((a, b) => {
      if (isHolosolUrl(a) && !isHolosolUrl(b)) return -1;
      if (isHolosolUrl(b) && !isHolosolUrl(a)) return 1;
      return (getCircuit(a).lastRttMs ?? 120) - (getCircuit(b).lastRttMs ?? 120);
    });
  const cooled = primaryOnly.filter((u) => isTripped(u, now));
  const ordered = [...healthy, ...cooled, LAST_RESORT_RPC_URL];

  if (healthy.length >= 2) {
    const primary = healthy[0]!;
    const secondary = healthy[1]!;
    const raceCtrl = new AbortController();
    const hedgeMs = isHolosolUrl(primary) ? HOLOSOL_HEDGE_DELAY_MS : HEDGE_DELAY_MS;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
    let secondaryStarted = false;
    let triggerSecondary: (() => void) | null = null;

    const p2 = new Promise<SingleRpcOutcome<T>>((resolve, reject) => {
      const startSecondary = () => {
        if (secondaryStarted) return;
        secondaryStarted = true;
        if (hedgeTimer !== null) {
          clearTimeout(hedgeTimer);
          hedgeTimer = null;
        }
        if (raceCtrl.signal.aborted) {
          reject(new Error('hedge skipped'));
          return;
        }
        callSingleRpc<T>(secondary, method, params, timeoutMs, env, raceCtrl.signal).then(
          resolve,
          reject,
        );
      };
      triggerSecondary = startSecondary;
      hedgeTimer = setTimeout(startSecondary, hedgeMs);
    });

    const p1 = callSingleRpc<T>(primary, method, params, timeoutMs, env, raceCtrl.signal).catch(
      (err) => {
        if (triggerSecondary) triggerSecondary();
        throw err;
      },
    );

    try {
      const winner = await Promise.any([p1, p2]);
      if (hedgeTimer !== null) clearTimeout(hedgeTimer);
      raceCtrl.abort();
      return winner;
    } catch {
      if (hedgeTimer !== null) clearTimeout(hedgeTimer);
      raceCtrl.abort();
    }
  }

  const startIdx = healthy.length >= 2 ? 2 : 0;
  let lastErr: unknown = new Error('All Solana RPC endpoints failed');
  for (let i = startIdx; i < ordered.length; i++) {
    const url = ordered[i]!;
    try {
      return await callSingleRpc<T>(url, method, params, timeoutMs, env);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

export async function rpcProxyForward(
  rpcs: readonly string[],
  id: string | number | null,
  method: string,
  params: unknown[],
  timeoutMs = 5000,
  env?: HolosolEnvConfig,
): Promise<{
  readonly payload: {
    readonly jsonrpc: '2.0';
    readonly id: string | number | null;
    readonly result?: unknown;
    readonly error?: { readonly code?: number; readonly message?: string; readonly data?: unknown };
  };
  readonly rpcHost: string;
  readonly rttMs: number;
  readonly plane: string | null;
}> {
  if (method !== 'sendTransaction') {
    const res = await rpcRaceCall<unknown>(rpcs, method, params, timeoutMs, env);
    return {
      payload: { jsonrpc: '2.0', id, result: res.result },
      rpcHost: redactRpcLabel(res.rpc),
      rttMs: res.rttMs,
      plane: res.plane,
    };
  }

  const now = Date.now();
  const primaryOnly = rpcs.filter((u) => u !== LAST_RESORT_RPC_URL);
  const healthy = primaryOnly
    .filter((u) => !isTripped(u, now))
    .sort((a, b) => {
      if (isHolosolUrl(a) && !isHolosolUrl(b)) return -1;
      if (isHolosolUrl(b) && !isHolosolUrl(a)) return 1;
      return (getCircuit(a).lastRttMs ?? 120) - (getCircuit(b).lastRttMs ?? 120);
    });
  const cooled = primaryOnly.filter((u) => isTripped(u, now));
  const ordered = [...healthy, ...cooled, LAST_RESORT_RPC_URL];

  let lastErr: unknown = new Error('All Solana RPC endpoints failed');
  for (const url of ordered) {
    const isHs = isHolosolUrl(url);
    const tokens = isHs ? getHolosolTokens(env) : [];
    const tryOrder = isHs && tokens.length > 0 ? getOrderedTokenIndices(tokens) : [-1];

    for (let a = 0; a < tryOrder.length; a++) {
      const idx = tryOrder[a]!;
      const token = idx >= 0 ? tokens[idx] : undefined;
      const hasMoreTokens = isHs && a + 1 < tryOrder.length;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const t0 = Date.now();
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: buildRpcHeadersWithToken(url, token),
          body: JSON.stringify({ jsonrpc: '2.0', id: id ?? 1, method, params }),
          signal: ctrl.signal,
        });
        const rttMs = Date.now() - t0;
        const ts = Date.now();
        if ((res.status === 401 || res.status === 402) && hasMoreTokens) {
          lastErr = new Error(`${redactRpcLabel(url)} HTTP ${res.status}`);
          continue;
        }
        if (
          res.status === 401 ||
          res.status === 402 ||
          res.status === 403 ||
          res.status === 429 ||
          res.status >= 500
        ) {
          tripEndpoint(url, `HTTP ${res.status}`, ts);
          lastErr = new Error(`${redactRpcLabel(url)} HTTP ${res.status}`);
          break;
        }
        const plane = isHs
          ? res.headers.get('X-Holosol-Plane') || res.headers.get('x-holosol-plane') || 'plane4-sendtx'
          : null;
        const data = (await res.json()) as {
          result?: unknown;
          error?: { code?: number; message?: string; data?: unknown };
        };
        if (data.error && isRateLimitOrBlockedRpcError(data.error.code, data.error.message ?? '')) {
          tripEndpoint(url, `RPC ${data.error.code ?? ''}: ${data.error.message ?? ''}`, ts);
          lastErr = new Error(data.error.message ?? 'Rate limited');
          break;
        }
        if (isHs && idx >= 0) preferredHolosolTokenIdx = idx;
        markOk(url, rttMs, ts);
        return {
          payload: {
            jsonrpc: '2.0',
            id,
            ...(data.error ? { error: data.error } : { result: data.result }),
          },
          rpcHost: redactRpcLabel(url),
          rttMs,
          plane,
        };
      } catch (err) {
        lastErr = err;
        break;
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw lastErr;
}

export interface RpcEndpointHealth {
  readonly endpoint: string;
  readonly ok: boolean;
  readonly rttMs: number | null;
  readonly slot: number | null;
  readonly plane: string | null;
  readonly cooldownRemainingMs: number;
  readonly error: string | null;
}

export interface RpcPoolHealthReport {
  readonly checkedAt: string;
  readonly healthyCount: number;
  readonly totalEndpoints: number;
  readonly fastestEndpoint: string | null;
  readonly fastestRttMs: number | null;
  readonly highestSlot: number;
  readonly holosol: HolosolStatus;
  readonly endpoints: readonly RpcEndpointHealth[];
}

export async function probeRpcPoolHealth(
  env?: HolosolEnvConfig,
  timeoutMs = 2500,
): Promise<RpcPoolHealthReport> {
  const holosol = await getHolosolStatusFresh(env, true);
  const rpcs = buildRpcPool(env);

  const results = await Promise.all(
    rpcs.map(async (url): Promise<RpcEndpointHealth> => {
      const label = redactRpcLabel(url);
      try {
        const res = await callSingleRpc<number>(
          url,
          'getSlot',
          [{ commitment: 'processed' }],
          timeoutMs,
          env,
        );
        return {
          endpoint: label,
          ok: true,
          rttMs: res.rttMs,
          slot: res.result,
          plane: res.plane,
          cooldownRemainingMs: 0,
          error: null,
        };
      } catch (err) {
        const c = getCircuit(url);
        const rem = Math.max(0, c.trippedUntil - Date.now());
        return {
          endpoint: label,
          ok: false,
          rttMs: null,
          slot: null,
          plane: null,
          cooldownRemainingMs: rem,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  const okList = results.filter((r) => r.ok && r.rttMs !== null);
  okList.sort((a, b) => (a.rttMs ?? 99_999) - (b.rttMs ?? 99_999));
  const fastest = okList[0] ?? null;
  const highestSlot = results.reduce((acc, r) => (r.slot && r.slot > acc ? r.slot : acc), 0);

  const hsResult = results.find((r) => r.endpoint.includes('holosol.xyz'));
  const finalHolosol: HolosolStatus =
    hsResult && hsResult.ok
      ? {
          ...holosol,
          leafSlot: Math.max(holosol.leafSlot, hsResult.slot ?? 0),
          plane: hsResult.plane ?? holosol.plane,
          autoPromoted: true,
          mode: 'promoted-primary',
        }
      : hsResult && !hsResult.ok
        ? {
            ...holosol,
            autoPromoted: false,
            plane: null,
            mode: holosol.authConfigured ? 'auth-402-fallback' : 'healthy-awaiting-key-or-x402', // gitleaks:allow
          }
        : holosol;

  return {
    checkedAt: new Date().toISOString(),
    healthyCount: okList.length,
    totalEndpoints: results.length,
    fastestEndpoint: fastest?.endpoint ?? null,
    fastestRttMs: fastest?.rttMs ?? null,
    highestSlot,
    holosol: finalHolosol,
    endpoints: results,
  };
}

