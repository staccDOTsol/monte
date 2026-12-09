import { declareDiscoveryExtension } from "@x402/extensions/bazaar";

/**
 * x402 Bazaar discovery metadata for the paid endpoints (input/output JSON schemas and examples).
 * Attached as `extensions` on each route; @x402/hono registers the bazaar resource-server extension
 * automatically when a route declares it, and facilitators that catalog resources pick it up.
 */

const amount = { type: "string", pattern: "^[1-9][0-9]*$", description: "Integer amount in base units (RGB precision / token decimals)" };
const evmAddress = { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" };
const assetId = { type: "string", description: 'RGB asset id ("rgb:...") or "btc"' };

const depositOut = {
  type: "object",
  properties: {
    deposit_id: { type: "string" },
    invoice: { type: "string", description: "RGB invoice, BOLT11 invoice, or BTC address to pay" },
    expires_at: { type: "integer" },
    state: { type: "string" },
  },
  required: ["deposit_id", "invoice", "expires_at"],
};

const withdrawalOut = {
  type: "object",
  properties: {
    withdrawal_id: { type: "string" },
    state: { type: "string" },
    route: { type: "string" },
    amount: { type: "string" },
    fee: { type: "string" },
  },
  required: ["withdrawal_id", "state"],
};

export const bazaarIn = declareDiscoveryExtension({
  bodyType: "json",
  input: { asset: "rgb:CJkb4YZw-jRiz2sk-~PARPio-wtVYI1c-XAEYCqO-wTfvRZ8", amount: "1000", recipient: "0x0000000000000000000000000000000000000001", rail: "onchain" },
  inputSchema: {
    type: "object",
    properties: { asset: assetId, amount, recipient: evmAddress, rail: { type: "string", enum: ["onchain", "lightning"] } },
    required: ["asset", "amount", "recipient", "rail"],
    additionalProperties: false,
  },
  output: {
    example: { deposit_id: "0x...", invoice: "rgb:...", expires_at: 1760000000, state: "awaiting_payment" },
    schema: depositOut,
  },
});

export const bazaarOut = declareDiscoveryExtension({
  bodyType: "json",
  input: { asset: "btc", amount: "50000", destination: "bcrt1q..." },
  inputSchema: {
    type: "object",
    properties: { asset: { type: "string", description: 'rgbAssetId, "btc", or the wrapped token address' }, amount, destination: { type: "string", description: "RGB invoice, BOLT11 invoice, or BTC address" } },
    required: ["asset", "amount", "destination"],
    additionalProperties: false,
  },
  output: { example: { withdrawal_id: "0x...", state: "requested", route: "btc_onchain", amount: "50000", fee: "50" }, schema: withdrawalOut },
});

export const bazaarUsdcToRgb = declareDiscoveryExtension({
  bodyType: "json",
  input: { amount: "1000000", destination: "rgb:~/~/~/bcrt:utxob:..." },
  inputSchema: {
    type: "object",
    properties: { amount: { ...amount, description: "USDC base units (6 decimals); the USDC.rgb402 mirror has the same precision" }, destination: { type: "string", description: "RGB invoice (or RGB Lightning invoice once the mirror exists)" } },
    required: ["amount", "destination"],
    additionalProperties: false,
  },
  output: { example: { withdrawal_id: "0x...", state: "requested", route: "rgb_onchain", amount: "1000000", fee: "10000" }, schema: withdrawalOut },
});

export const bazaarRgbToUsdc = declareDiscoveryExtension({
  bodyType: "json",
  input: { amount: "1000000", recipient: "0x0000000000000000000000000000000000000001" },
  inputSchema: {
    type: "object",
    properties: { amount, recipient: evmAddress },
    required: ["amount", "recipient"],
    additionalProperties: false,
  },
  output: { example: { deposit_id: "0x...", invoice: "rgb:...", expires_at: 1760000000, state: "awaiting_payment" }, schema: depositOut },
});

