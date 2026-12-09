import { parseJsonBig, stringifyJsonBig } from "../json.js";
import type { RlnApi } from "./types.js";

/** Error returned by RLN: `{ error, code, name }` where name is the APIError variant (e.g. "LockedNode"). */
export class RlnError extends Error {
  constructor(
    readonly status: number,
    readonly rlnName: string,
    message: string,
    readonly path: string,
  ) {
    super(`RLN ${path} failed (${status} ${rlnName}): ${message}`);
    this.name = "RlnError";
  }
}

/** Transport failure (RLN unreachable or timed out). The outcome of a mutating call is unknown. */
export class RlnTransportError extends Error {
  constructor(
    readonly path: string,
    cause: unknown,
  ) {
    super(`RLN ${path} unreachable: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "RlnTransportError";
  }
}

export function isRlnError(e: unknown, ...names: string[]): e is RlnError {
  return e instanceof RlnError && (names.length === 0 || names.includes(e.rlnName));
}

export interface RlnClientOptions {
  baseUrl: string;
  /** Optional Biscuit bearer token (RLN started with --root-public-key). */
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Minimal typed RLN REST client. It never retries mutating calls: the callers own the
 * exactly-once logic (persist intent, call once, reconcile on restart).
 */
export class RlnClient implements RlnApi {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: RlnClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.opts.token) headers.authorization = `Bearer ${this.opts.token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : stringifyJsonBig(body),
        signal: AbortSignal.timeout(timeoutMs ?? this.opts.timeoutMs ?? 120_000),
      });
    } catch (e) {
      throw new RlnTransportError(path, e);
    }
    const text = await res.text();
    let parsed: unknown = undefined;
    if (text.length > 0) {
      try {
        parsed = parseJsonBig(text);
      } catch {
        parsed = undefined;
      }
    }
    if (!res.ok) {
      const p = (parsed ?? {}) as { error?: string; name?: string };
      throw new RlnError(res.status, p.name ?? "Unknown", p.error ?? text.slice(0, 500), path);
    }
    return parsed as T;
  }

  init: RlnApi["init"] = (req) => this.call("POST", "/init", req);
  unlock: RlnApi["unlock"] = async (req) => {
    await this.call("POST", "/unlock", req, 600_000);
  };
  lock: RlnApi["lock"] = async () => {
    await this.call("POST", "/lock", undefined, 300_000);
  };
  backup: RlnApi["backup"] = async (req) => {
    await this.call("POST", "/backup", req, 600_000);
  };
  nodeinfo: RlnApi["nodeinfo"] = () => this.call("GET", "/nodeinfo");
  networkinfo: RlnApi["networkinfo"] = () => this.call("GET", "/networkinfo");
  address: RlnApi["address"] = () => this.call("POST", "/address");
  btcbalance: RlnApi["btcbalance"] = (req) => this.call("POST", "/btcbalance", req);
  assetbalance: RlnApi["assetbalance"] = (req) => this.call("POST", "/assetbalance", req);
  listassets: RlnApi["listassets"] = (req) => this.call("POST", "/listassets", req);
  assetmetadata: RlnApi["assetmetadata"] = (req) => this.call("POST", "/assetmetadata", req);
  createutxos: RlnApi["createutxos"] = async (req) => {
    await this.call("POST", "/createutxos", req, 300_000);
  };
  rgbinvoice: RlnApi["rgbinvoice"] = (req) => this.call("POST", "/rgbinvoice", req);
  decodergbinvoice: RlnApi["decodergbinvoice"] = (req) => this.call("POST", "/decodergbinvoice", req);
  decodelninvoice: RlnApi["decodelninvoice"] = (req) => this.call("POST", "/decodelninvoice", req);
  invoicestatus: RlnApi["invoicestatus"] = (req) => this.call("POST", "/invoicestatus", req);
  listtransfers: RlnApi["listtransfers"] = (req) => this.call("POST", "/listtransfers", req);
  refreshtransfers: RlnApi["refreshtransfers"] = (req) => this.call("POST", "/refreshtransfers", req, 300_000);
  sendrgb: RlnApi["sendrgb"] = (req) => this.call("POST", "/sendrgb", req, 300_000);
  sendbtc: RlnApi["sendbtc"] = (req) => this.call("POST", "/sendbtc", req, 300_000);
  lninvoice: RlnApi["lninvoice"] = (req) => this.call("POST", "/lninvoice", req);
  getpayment: RlnApi["getpayment"] = (req) => this.call("POST", "/getpayment", req);
  listpayments: RlnApi["listpayments"] = () => this.call("GET", "/listpayments");
  sendpayment: RlnApi["sendpayment"] = (req) => this.call("POST", "/sendpayment", req, 300_000);
  issueassetifa: RlnApi["issueassetifa"] = (req) => this.call("POST", "/issueassetifa", req, 300_000);
  inflate: RlnApi["inflate"] = (req) => this.call("POST", "/inflate", req, 300_000);
  listchannels: RlnApi["listchannels"] = () => this.call("GET", "/listchannels");
  listtransactions: RlnApi["listtransactions"] = (req) => this.call("POST", "/listtransactions", req, 300_000);
  listunspents: RlnApi["listunspents"] = (req) => this.call("POST", "/listunspents", req, 300_000);
}

