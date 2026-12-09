// Subset of the RGB Lightning Node API (docs/rln-openapi.yaml) the amm uses.
// Field names are verbatim from the spec. `null` asset means BTC (msat on LN).

export type Assignment =
  | { type: "Fungible"; value: number }
  | { type: "NonFungible" }
  | { type: "InflationRight"; value: number }
  | { type: "Any" };

export interface MakerInitRequest {
  qty_from: number;
  qty_to: number;
  from_asset: string | null;
  to_asset: string | null;
  timeout_sec: number;
}
export interface MakerInitResponse {
  payment_hash: string;
  payment_secret: string;
  swapstring: string;
}
export interface MakerExecuteRequest {
  swapstring: string;
  payment_secret: string;
  taker_pubkey: string;
}
export type SwapStatus = "Waiting" | "Pending" | "Succeeded" | "Expired" | "Failed";
export interface RlnSwap {
  qty_from: number;
  qty_to: number;
  from_asset?: string | null;
  to_asset?: string | null;
  payment_hash: string;
  status: SwapStatus;
  requested_at: number;
  initiated_at?: number | null;
  expires_at: number;
  completed_at?: number | null;
}

export interface RgbInvoiceRequest {
  min_confirmations: number;
  asset_id?: string | null;
  assignment?: Assignment | null;
  expiration_timestamp: number;
  witness: boolean;
  transport_endpoints: string[];
}
export interface RgbInvoiceResponse {
  recipient_id: string;
  invoice: string;
  expiration_timestamp: number;
  batch_transfer_idx: number;
}
export interface DecodeRgbInvoiceResponse {
  recipient_id: string;
  recipient_type: "Blind" | "Witness";
  asset_schema?: "Nia" | "Uda" | "Cfa" | "Ifa" | null;
  asset_id?: string | null;
  assignment: Assignment;
  network: string;
  expiration_timestamp?: number | null;
  transport_endpoints: string[];
}

export type TransferStatus =
  | "Initiated"
  | "WaitingCounterparty"
  | "WaitingSafeHeight"
  | "WaitingConfirmations"
  | "WaitingBroadcast"
  | "Settled"
  | "Failed";
export type TransferKind = "Issuance" | "ReceiveBlind" | "ReceiveWitness" | "Send" | "Inflation" | "Burn";
export interface RlnTransfer {
  idx: number;
  created_at: number;
  updated_at: number;
  status: TransferStatus;
  requested_assignment?: Assignment | null;
  assignments: Assignment[];
  kind: TransferKind;
  txid?: string | null;
  recipient_id?: string | null;
  receive_utxo?: string | null;
  change_utxo?: string | null;
  expiration_timestamp?: number | null;
}

export interface Recipient {
  recipient_id: string;
  witness_data?: { amount_sat: number; blinding?: number | null } | null;
  assignment: Assignment;
  transport_endpoints: string[];
}
export interface SendRgbRequest {
  donation: boolean;
  fee_rate: number;
  min_confirmations: number;
  recipient_map: Record<string, Recipient[]>;
  expiration_timestamp: number;
}

export interface AssetBalance {
  settled: number;
  future: number;
  spendable: number;
  offchain_outbound: number;
  offchain_inbound: number;
}
export interface IssueAssetIfaRequest {
  amounts: number[];
  inflation_amounts: number[];
  ticker: string;
  name: string;
  precision: number;
  reject_list_url?: string | null;
}
export interface IssueAssetUdaRequest {
  ticker: string;
  name: string;
  details?: string | null;
  precision: number;
  media_file_digest?: string | null;
  attachments_file_digests: string[];
}
export interface IssuedAsset {
  asset_id: string;
  ticker?: string;
  name: string;
  details?: string | null;
  precision: number;
}
export interface InflateRequest {
  asset_id: string;
  inflation_amounts: number[];
  fee_rate: number;
  min_confirmations: number;
}

export interface Channel {
  channel_id: string;
  peer_pubkey: string;
  ready: boolean;
  is_usable: boolean;
  capacity_sat: number;
  outbound_balance_msat: number;
  inbound_balance_msat: number;
  next_outbound_htlc_limit_msat: number;
  next_outbound_htlc_minimum_msat?: number;
  asset_id?: string | null;
  asset_local_amount?: number | null;
  asset_remote_amount?: number | null;
}

/**
 * What the amm needs from an RGB Lightning Node. Inside the host this is the
 * covenant's policy-gated client; tests use FakeRln. Every method maps 1:1 to
 * an RLN endpoint of the same name.
 */
export interface RlnApi {
  nodeinfo(): Promise<{ pubkey: string }>;
  listchannels(): Promise<{ channels: Channel[] }>;
  assetbalance(req: { asset_id: string }): Promise<AssetBalance>;
  makerinit(req: MakerInitRequest): Promise<MakerInitResponse>;
  makerexecute(req: MakerExecuteRequest): Promise<Record<string, never>>;
  getswap(req: { payment_hash: string; taker: boolean }): Promise<{ swap: RlnSwap }>;
  rgbinvoice(req: RgbInvoiceRequest): Promise<RgbInvoiceResponse>;
  decodergbinvoice(req: { invoice: string }): Promise<DecodeRgbInvoiceResponse>;
  refreshtransfers(req: { asset_id?: string | null; filter: unknown[]; skip_sync: boolean }): Promise<unknown>;
  listtransfers(req: { asset_filter: { type: "Id"; value: string } }): Promise<{ transfers: RlnTransfer[] }>;
  sendrgb(req: SendRgbRequest): Promise<{ txid: string }>;
  issueassetifa(req: IssueAssetIfaRequest): Promise<{ asset: IssuedAsset }>;
  issueassetuda(req: IssueAssetUdaRequest): Promise<{ asset: IssuedAsset }>;
  issueassetnia(req: { amounts: number[]; ticker: string; name: string; precision: number }): Promise<{ asset: IssuedAsset }>;
  inflate(req: InflateRequest): Promise<{ txid: string }>;
  listassets(req: { filter_asset_schemas: ("Nia" | "Uda" | "Cfa" | "Ifa")[] }): Promise<{
    nia?: IssuedAsset[] | null;
    uda?: IssuedAsset[] | null;
    cfa?: IssuedAsset[] | null;
    ifa?: IssuedAsset[] | null;
  }>;
  /** Colorable UTXOs for issuance and blinded receives (a free, non-gated call on the host). */
  createutxos?(req: { up_to: boolean; num: number; size: number | null; fee_rate: number; skip_sync: boolean }): Promise<unknown>;
}

export const RLN_METHODS = [
  "nodeinfo",
  "listchannels",
  "assetbalance",
  "makerinit",
  "makerexecute",
  "getswap",
  "rgbinvoice",
  "decodergbinvoice",
  "refreshtransfers",
  "listtransfers",
  "sendrgb",
  "issueassetifa",
  "issueassetuda",
  "issueassetnia",
  "inflate",
  "listassets",
  "createutxos",
] as const satisfies readonly (keyof RlnApi)[];

/** RLN HTLC_MIN_MSAT: every RGB Lightning payment carries at least this much BTC (verified on regtest). */
export const HTLC_MIN_MSAT = 3_000_000;

export class RlnError extends Error {
  constructor(
    public readonly endpoint: string,
    public readonly httpStatus: number | null,
    message: string,
    /** true when the request may or may not have taken effect (timeout, connection reset) */
    public readonly ambiguous: boolean,
  ) {
    super(`RLN ${endpoint}: ${message}`);
    this.name = "RlnError";
  }
}

