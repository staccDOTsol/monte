// RlnApi over HTTP. The host normally injects its own policy-gated client; this
// one exists so the amm can also be driven directly (dev, regtest at
// 127.0.0.1:3101/3102). `rlnFromCaller` adapts any generic `post(path, body)`
// transport (e.g. the host's gated client) to RlnApi.
import { RLN_METHODS, RlnError, type RlnApi } from "./types.js";

const GET_ENDPOINTS = new Set(["nodeinfo", "listchannels", "listswaps", "networkinfo", "listpeers", "listpayments"]);

export type RlnCaller = (endpoint: string, body: unknown, method: "GET" | "POST") => Promise<unknown>;

export function rlnFromCaller(call: RlnCaller): RlnApi {
  const api: Record<string, unknown> = {};
  for (const m of RLN_METHODS) {
    api[m] = (body?: unknown) => call(m, body ?? null, GET_ENDPOINTS.has(m) ? "GET" : "POST");
  }
  return api as unknown as RlnApi;
}

export function httpRln(baseUrl: string, opts: { token?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {}): RlnApi {
  const f = opts.fetchImpl ?? fetch;
  const base = baseUrl.replace(/\/+$/, "");
  return rlnFromCaller(async (endpoint, body, method) => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (method === "POST") headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await f(`${base}/${endpoint}`, {
        method,
        headers,
        body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      });
    } catch (e) {
      // the request may have reached the node: callers must treat as ambiguous
      throw new RlnError(endpoint, null, (e as Error).message, true);
    }
    const text = await res.text();
    if (!res.ok) {
      // 5xx after the node accepted the request can still be ambiguous for side-effecting calls
      throw new RlnError(endpoint, res.status, text.slice(0, 500), res.status >= 500);
    }
    return text.length ? JSON.parse(text) : {};
  });
}

