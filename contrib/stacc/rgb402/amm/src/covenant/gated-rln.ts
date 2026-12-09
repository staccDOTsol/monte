// Adapts the host's policy-gated RLN client (host/src/rln.ts GatedRln: free
// reads via `read`, value-moving calls via `act` with policy Actions) to the
// RlnApi the engine uses. Each gated call declares the value it moves so the
// covenant's ruleset (assets, destinations, maxPerTx, rolling windows) is
// enforced by the host before RLN is touched.
import { RlnError, type RlnApi, type SendRgbRequest } from "../settlement/rln/types.js";

export interface PolicyAction {
  kind: string;
  asset?: string;
  amount?: bigint;
  destination?: string;
}

export interface GatedRlnLike {
  read<T = unknown>(path: string, body?: unknown): Promise<T>;
  act<T = unknown>(path: string, body: unknown, actions: PolicyAction[]): Promise<T>;
}

/** Host errors: RlnError(path, status, body) for HTTP failures, PolicyDenied for gate refusals, TypeError for transport. */
function mapError(path: string, e: unknown): never {
  const err = e as { status?: unknown; name?: string; constructor?: { name?: string }; message?: string };
  const msg = err?.message ?? String(e);
  if (err?.constructor?.name === "PolicyDenied" || /not allowed for covenants|requires .* actions|not a free call/.test(msg)) {
    throw new RlnError(path, 403, `policy: ${msg}`, false);
  }
  if (typeof err?.status === "number") throw new RlnError(path, err.status, msg, err.status >= 500);
  // fetch failures: the request may or may not have reached the node
  throw new RlnError(path, null, msg, true);
}

function asset(a: string | null | undefined): string {
  return a ?? "btc";
}

/** swapstring = qty_from/from_asset/qty_to/to_asset/expiry/payment_hash */
function swapstringToAsset(swapstring: string): string {
  const parts = swapstring.split("/");
  const to = parts[3];
  return !to || to === "btc" || to === "null" ? "btc" : to;
}

export function rlnFromGated(g: GatedRlnLike): RlnApi {
  const read =
    <T>(path: string) =>
    async (body?: unknown): Promise<T> => {
      try {
        return await g.read<T>(path, body);
      } catch (e) {
        mapError(path, e);
      }
    };
  const act = async <T>(path: string, body: unknown, actions: PolicyAction[]): Promise<T> => {
    try {
      return await g.act<T>(path, body, actions);
    } catch (e) {
      mapError(path, e);
    }
  };
  return {
    nodeinfo: () => read<{ pubkey: string }>("nodeinfo")(),
    listchannels: () => read<any>("listchannels")(),
    assetbalance: (req) => read<any>("assetbalance")(req),
    getswap: (req) => read<any>("getswap")(req),
    rgbinvoice: (req) => read<any>("rgbinvoice")(req),
    decodergbinvoice: (req) => read<any>("decodergbinvoice")(req),
    refreshtransfers: (req) => read<any>("refreshtransfers")(req),
    listtransfers: (req) => read<any>("listtransfers")(req),
    listassets: (req) => read<any>("listassets")(req),
    createutxos: (req) => read<unknown>("createutxos")(req),
    // value is charged against the ruleset when the quote is made (maxPerTx rejects oversize quotes
    // before the pool is locked); execute re-checks asset rules without double-charging the window
    makerinit: (req) =>
      act("makerinit", req, [{ kind: "rln.swap.maker", asset: asset(req.to_asset), amount: BigInt(req.qty_to) }]),
    makerexecute: (req) => act("makerexecute", req, [{ kind: "rln.swap.maker", asset: swapstringToAsset(req.swapstring) }]),
    sendrgb: (req: SendRgbRequest) =>
      act(
        "sendrgb",
        req,
        Object.entries(req.recipient_map).flatMap(([assetId, rs]) =>
          rs.map((r) => ({
            kind: "rln.sendrgb",
            asset: assetId,
            amount: r.assignment.type === "Fungible" ? BigInt(r.assignment.value) : 1n,
            destination: r.recipient_id,
          })),
        ),
      ),
    issueassetifa: (req) => act("issueassetifa", req, [{ kind: "rln.issue", amount: BigInt(req.amounts.reduce((x, y) => x + y, 0)) }]),
    issueassetnia: (req) => act("issueassetnia", req, [{ kind: "rln.issue", amount: BigInt(req.amounts.reduce((x, y) => x + y, 0)) }]),
    issueassetuda: (req) => act("issueassetuda", req, [{ kind: "rln.issue", amount: 1n }]),
    inflate: (req) =>
      act("inflate", req, [{ kind: "rln.inflate", asset: req.asset_id, amount: BigInt(req.inflation_amounts.reduce((x, y) => x + y, 0)) }]),
  };
}

