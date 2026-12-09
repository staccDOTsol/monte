/**
 * Typed subset of the RGB Lightning Node REST API (docs/rln-openapi.yaml), covering only the
 * endpoints the bridge uses. Every JSON integer is a bigint (see core/json.ts), so integer fields
 * are typed `bigint` here; request integers may be passed as bigint or number.
 */

export type Int = bigint;
export type IntIn = bigint | number;

export type BitcoinNetwork = "Mainnet" | "Testnet" | "Testnet4" | "Signet" | "SignetCustom" | "Regtest";
export type AssetSchema = "Nia" | "Uda" | "Cfa" | "Ifa";
export type HTLCStatus = "Pending" | "Succeeded" | "Failed";
export type InvoiceStatus = "Pending" | "Succeeded" | "Failed" | "Expired";
export type TransferStatus =
  | "Initiated"
  | "WaitingCounterparty"
  | "WaitingSafeHeight"
  | "WaitingConfirmations"
  | "WaitingBroadcast"
  | "Settled"
  | "Failed";
export type TransferKind = "Issuance" | "ReceiveBlind" | "ReceiveWitness" | "Send" | "Inflation" | "Burn";
export type TransactionType = "RgbSend" | "Drain" | "CreateUtxos" | "SendBtc" | "Incoming";

export type Assignment =
  | { type: "Fungible"; value: IntIn }
  | { type: "NonFungible" }
  | { type: "InflationRight"; value: IntIn }
  | { type: "Any" };

export type AssetFilter = { type: "AnyOrNone" } | { type: "None" } | { type: "Id"; value: string };

export type LdkChainSync =
  | {
      mode: "BlockSync";
      config: { bitcoind_rpc_username: string; bitcoind_rpc_password: string; bitcoind_rpc_host: string; bitcoind_rpc_port: number };
    }
  | { mode: "TransactionSync"; config: { indexer_url: string } };

export interface InitRequest {
  password: string;
  mnemonic?: string | null;
}
export interface InitResponse {
  mnemonic: string;
}

export interface UnlockRequest {
  password: string;
  ldk_chain_sync: LdkChainSync;
  indexer_url: string;
  announce_addresses: string[];
  announce_alias?: string | null;
}

export interface NodeInfoResponse {
  pubkey: string;
  num_channels: Int;
  num_usable_channels: Int;
  local_balance_sat: Int;
  eventual_close_fees_sat: Int;
  pending_outbound_payments_sat: Int;
  num_peers: Int;
  account_xpub_vanilla: string;
  account_xpub_colored: string;
  max_media_upload_size_mb: Int;
  rgb_htlc_min_msat: Int;
  rgb_channel_capacity_min_sat: Int;
  channel_capacity_min_sat: Int;
  channel_capacity_max_sat: Int;
  channel_asset_min_amount: Int;
  channel_asset_max_amount: Int;
  network_nodes: Int;
  network_channels: Int;
}

export interface NetworkInfoResponse {
  network: BitcoinNetwork;
  height: Int;
}

export interface BtcBalance {
  settled: Int;
  future: Int;
  spendable: Int;
}
export interface BtcBalanceResponse {
  vanilla: BtcBalance;
  colored: BtcBalance;
}

export interface AssetBalanceResponse {
  settled: Int;
  future: Int;
  spendable: Int;
  offchain_outbound: Int;
  offchain_inbound: Int;
}

interface AssetCommon {
  asset_id: string;
  name: string;
  details?: string | null;
  precision: Int;
  timestamp: Int;
  added_at: Int;
  balance: AssetBalanceResponse;
}
export interface AssetNIA extends AssetCommon {
  ticker: string;
  issued_supply: Int;
}
export interface AssetCFA extends AssetCommon {
  issued_supply: Int;
}
export interface AssetIFA extends AssetCommon {
  ticker: string;
  initial_supply: Int;
  max_supply: Int;
  known_circulating_supply: Int;
  reject_list_url?: string | null;
}
export interface AssetUDA extends AssetCommon {
  ticker: string;
}
export interface ListAssetsResponse {
  nia: AssetNIA[] | null;
  uda: AssetUDA[] | null;
  cfa: AssetCFA[] | null;
  ifa: AssetIFA[] | null;
}

export interface AssetMetadataResponse {
  asset_schema: AssetSchema;
  initial_supply: Int;
  max_supply: Int;
  known_circulating_supply: Int;
  timestamp: Int;
  name: string;
  precision: Int;
  ticker?: string | null;
  details?: string | null;
}

export interface CreateUtxosRequest {
  up_to: boolean;
  num?: IntIn | null;
  size?: IntIn | null;
  fee_rate: IntIn;
  skip_sync: boolean;
}

export interface RgbInvoiceRequest {
  min_confirmations: IntIn;
  asset_id?: string | null;
  assignment?: Assignment | null;
  expiration_timestamp: IntIn;
  witness: boolean;
  transport_endpoints: string[];
}
export interface RgbInvoiceResponse {
  recipient_id: string;
  invoice: string;
  expiration_timestamp: Int;
  batch_transfer_idx: Int;
}

export interface DecodeRgbInvoiceResponse {
  recipient_id: string;
  recipient_type: "Blind" | "Witness";
  asset_schema?: AssetSchema | null;
  asset_id?: string | null;
  assignment: { type: "Fungible"; value: Int } | { type: "NonFungible" } | { type: "InflationRight"; value: Int } | { type: "Any" };
  network: BitcoinNetwork;
  expiration_timestamp?: Int | null;
  transport_endpoints: string[];
  unknown_query_params: Record<string, string>;
}

export interface DecodeLnInvoiceResponse {
  amt_msat?: Int | null;
  expiry_sec: Int;
  timestamp: Int;
  asset_id?: string | null;
  asset_amount?: Int | null;
  description?: string | null;
  description_hash?: string | null;
  payment_hash: string;
  payment_secret: string;
  payee_pubkey?: string | null;
  network: BitcoinNetwork;
}

export interface Transfer {
  idx: Int;
  created_at: Int;
  updated_at: Int;
  status: TransferStatus;
  requested_assignment?: DecodeRgbInvoiceResponse["assignment"] | null;
  assignments: DecodeRgbInvoiceResponse["assignment"][];
  kind: TransferKind;
  txid?: string | null;
  recipient_id?: string | null;
  receive_utxo?: string | null;
  change_utxo?: string | null;
  expiration_timestamp?: Int | null;
  transport_endpoints: { endpoint: string; transport_type: "JsonRpc"; used: boolean }[];
}

export interface RefreshRequest {
  asset_id?: string | null;
  filter: { status: "WaitingCounterparty" | "WaitingConfirmations"; incoming: boolean }[];
  skip_sync: boolean;
}

export interface Recipient {
  recipient_id: string;
  witness_data?: { amount_sat: IntIn; blinding?: IntIn | null } | null;
  assignment: Assignment;
  transport_endpoints: string[];
}
export interface SendRgbRequest {
  donation: boolean;
  fee_rate: IntIn;
  min_confirmations: IntIn;
  expiration_timestamp: IntIn;
  recipient_map: Record<string, Recipient[]>;
}

export interface SendBtcRequest {
  amount: IntIn;
  address: string;
  fee_rate: IntIn;
  skip_sync: boolean;
}

export interface LnInvoiceRequest {
  amt_msat?: IntIn | null;
  expiry_sec: IntIn;
  asset_id?: string | null;
  asset_amount?: IntIn | null;
  description?: string | null;
  description_hash?: string | null;
}

export interface Payment {
  amt_msat?: Int | null;
  asset_amount?: Int | null;
  asset_id?: string | null;
  payment_hash: string;
  inbound: boolean;
  status: HTLCStatus;
  created_at: Int;
  updated_at: Int;
  payee_pubkey: string;
  preimage?: string | null;
  description?: string | null;
  description_hash?: string | null;
}

export interface SendPaymentRequest {
  invoice: string;
  amt_msat?: IntIn | null;
  asset_id?: string | null;
  asset_amount?: IntIn | null;
}
export interface SendPaymentResponse {
  payment_id: string;
  payment_hash?: string | null;
  payment_secret?: string | null;
  status: HTLCStatus;
}

export interface IssueAssetIfaRequest {
  amounts: IntIn[];
  inflation_amounts: IntIn[];
  ticker: string;
  name: string;
  precision: IntIn;
  reject_list_url?: string | null;
}

export interface InflateRequest {
  asset_id: string;
  inflation_amounts: IntIn[];
  fee_rate: IntIn;
  min_confirmations: IntIn;
}

export interface Channel {
  channel_id: string;
  funding_txid?: string | null;
  peer_pubkey: string;
  peer_alias?: string | null;
  short_channel_id?: Int | null;
  status: "Opening" | "Opened" | "Closing";
  ready: boolean;
  capacity_sat: Int;
  local_balance_sat: Int;
  outbound_balance_msat: Int;
  inbound_balance_msat: Int;
  next_outbound_htlc_limit_msat: Int;
  next_outbound_htlc_minimum_msat: Int;
  is_usable: boolean;
  public: boolean;
  asset_id?: string | null;
  asset_local_amount?: Int | null;
  asset_remote_amount?: Int | null;
}

export interface Transaction {
  transaction_type: TransactionType;
  txid: string;
  received: Int;
  sent: Int;
  fee: Int;
  confirmation_time?: { height: Int; timestamp: Int } | null;
}

export interface Unspent {
  utxo: { outpoint: string; btc_amount: Int; colorable: boolean; exists: boolean; derivation_index?: Int | null };
  rgb_allocations: { asset_id?: string | null; assignment: DecodeRgbInvoiceResponse["assignment"]; settled: boolean }[];
  pending_blinded: Int;
}

/** The RLN operations the bridge depends on. Implemented by RlnClient, mockable in tests, and
 * implementable by a host that wants to interpose a policy check. */
export interface RlnApi {
  init(req: InitRequest): Promise<InitResponse>;
  unlock(req: UnlockRequest): Promise<void>;
  lock(): Promise<void>;
  backup(req: { backup_path: string; password: string }): Promise<void>;
  nodeinfo(): Promise<NodeInfoResponse>;
  networkinfo(): Promise<NetworkInfoResponse>;
  address(): Promise<{ address: string }>;
  btcbalance(req: { skip_sync: boolean }): Promise<BtcBalanceResponse>;
  assetbalance(req: { asset_id: string }): Promise<AssetBalanceResponse>;
  listassets(req: { filter_asset_schemas: AssetSchema[] }): Promise<ListAssetsResponse>;
  assetmetadata(req: { asset_id: string }): Promise<AssetMetadataResponse>;
  createutxos(req: CreateUtxosRequest): Promise<void>;
  rgbinvoice(req: RgbInvoiceRequest): Promise<RgbInvoiceResponse>;
  decodergbinvoice(req: { invoice: string }): Promise<DecodeRgbInvoiceResponse>;
  decodelninvoice(req: { invoice: string }): Promise<DecodeLnInvoiceResponse>;
  invoicestatus(req: { invoice: string }): Promise<{ status: InvoiceStatus }>;
  listtransfers(req: { asset_filter: AssetFilter; txid?: string | null }): Promise<{ transfers: Transfer[] }>;
  refreshtransfers(req: RefreshRequest): Promise<{ transfers: Record<string, { updated_status?: TransferStatus | null; failure?: { name: string; message: string } | null }> }>;
  sendrgb(req: SendRgbRequest): Promise<{ txid: string }>;
  sendbtc(req: SendBtcRequest): Promise<{ txid: string }>;
  lninvoice(req: LnInvoiceRequest): Promise<{ invoice: string }>;
  getpayment(req: { payment_hash: string }): Promise<{ payment: Payment }>;
  listpayments(): Promise<{ payments: Payment[] }>;
  sendpayment(req: SendPaymentRequest): Promise<SendPaymentResponse>;
  issueassetifa(req: IssueAssetIfaRequest): Promise<{ asset: AssetIFA }>;
  inflate(req: InflateRequest): Promise<{ txid: string }>;
  listchannels(): Promise<{ channels: Channel[] }>;
  listtransactions(req: { skip_sync: boolean }): Promise<{ transactions: Transaction[] }>;
  listunspents(req: { settled_only: boolean; skip_sync: boolean }): Promise<{ unspents: Unspent[] }>;
}

