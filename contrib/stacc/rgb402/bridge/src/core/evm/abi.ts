import { RGB402FactoryAbi, RGB402TokenAbi } from "./abi.generated.js";

/**
 * Contract ABIs.
 *
 *  - factoryAbi / tokenAbi: the ABIs exported by /contracts (contracts/abi/*.json), imported through
 *    abi.generated.ts (`npm run abi:sync` regenerates it, keeping viem's literal types).
 *  - requiredFactoryAbi / requiredTokenAbi: the interface the bridge depends on, written by hand.
 *    abiCheck.ts verifies at startup (against contracts/abi when present) and in tests (against the
 *    generated file) that every required entry exists with the same signature, so contract drift
 *    fails loudly instead of silently mis-decoding events. Bridge key rotation (proposeBridge /
 *    acceptBridge) is deliberately not required: the service never rotates itself via any endpoint.
 */

export const factoryAbi = RGB402FactoryAbi;
export const tokenAbi = RGB402TokenAbi;

export const requiredFactoryAbi = [
  { type: "function", name: "bridge", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  {
    type: "function",
    name: "deployToken",
    stateMutability: "nonpayable",
    inputs: [
      { name: "rgbAssetId", type: "string" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "decimals", type: "uint8" },
    ],
    outputs: [{ name: "token", type: "address" }],
  },
  { type: "function", name: "tokenOf", stateMutability: "view", inputs: [{ name: "rgbAssetId", type: "string" }], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "predictToken", stateMutability: "view", inputs: [{ name: "rgbAssetId", type: "string" }], outputs: [{ name: "", type: "address" }] },
  {
    type: "function",
    name: "checkpoint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "seq", type: "uint64" },
      { name: "root", type: "bytes32" },
    ],
    outputs: [],
  },
  { type: "function", name: "stateSeq", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "stateRoot", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bytes32" }] },
  {
    type: "function",
    name: "renewLease",
    stateMutability: "nonpayable",
    inputs: [
      { name: "id", type: "bytes32" },
      { name: "until", type: "uint64" },
    ],
    outputs: [],
  },
  { type: "function", name: "instanceId", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bytes32" }] },
  { type: "function", name: "leaseExpiry", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  {
    type: "event",
    name: "TokenDeployed",
    anonymous: false,
    inputs: [
      { name: "rgbAssetIdHash", type: "bytes32", indexed: true },
      { name: "rgbAssetId", type: "string", indexed: false },
      { name: "token", type: "address", indexed: true },
    ],
  },
  {
    type: "event",
    name: "Checkpoint",
    anonymous: false,
    inputs: [
      { name: "seq", type: "uint64", indexed: true },
      { name: "root", type: "bytes32", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Lease",
    anonymous: false,
    inputs: [
      { name: "id", type: "bytes32", indexed: false },
      { name: "until", type: "uint64", indexed: false },
    ],
  },
  { type: "error", name: "NotBridge", inputs: [{ name: "caller", type: "address" }] },
  {
    type: "error",
    name: "TokenAlreadyDeployed",
    inputs: [
      { name: "rgbAssetId", type: "string" },
      { name: "token", type: "address" },
    ],
  },
  {
    type: "error",
    name: "InvalidCheckpointSeq",
    inputs: [
      { name: "expected", type: "uint64" },
      { name: "provided", type: "uint64" },
    ],
  },
  {
    type: "error",
    name: "LeaseHeld",
    inputs: [
      { name: "holder", type: "bytes32" },
      { name: "until", type: "uint64" },
    ],
  },
] as const;

/** RGB402Token (and the EIP-3009 subset shared with USDC / MockUSDC). */
export const requiredTokenAbi = [
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
  { type: "function", name: "version", stateMutability: "pure", inputs: [], outputs: [{ name: "", type: "string" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "rgbAssetId", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "string" }] },
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "depositId", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "burnToBitcoin",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "destination", type: "string" },
    ],
    outputs: [{ name: "outId", type: "bytes32" }],
  },
  {
    type: "function",
    name: "bridgeBurn",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "outId", type: "bytes32" },
      { name: "destination", type: "string" },
    ],
    outputs: [],
  },
  { type: "function", name: "depositProcessed", stateMutability: "view", inputs: [{ name: "depositId", type: "bytes32" }], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "outIdUsed", stateMutability: "view", inputs: [{ name: "outId", type: "bytes32" }], outputs: [{ name: "", type: "bool" }] },
  {
    type: "function",
    name: "authorizationState",
    stateMutability: "view",
    inputs: [
      { name: "authorizer", type: "address" },
      { name: "nonce", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "transferWithAuthorization",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "transferWithAuthorization",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "event",
    name: "Transfer",
    anonymous: false,
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "BridgedIn",
    anonymous: false,
    inputs: [
      { name: "depositId", type: "bytes32", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "BridgeOut",
    anonymous: false,
    inputs: [
      { name: "outId", type: "bytes32", indexed: true },
      { name: "from", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "destination", type: "string", indexed: false },
    ],
  },
  {
    type: "event",
    name: "AuthorizationUsed",
    anonymous: false,
    inputs: [
      { name: "authorizer", type: "address", indexed: true },
      { name: "nonce", type: "bytes32", indexed: true },
    ],
  },
  { type: "error", name: "DepositAlreadyProcessed", inputs: [{ name: "depositId", type: "bytes32" }] },
  { type: "error", name: "OutIdAlreadyUsed", inputs: [{ name: "outId", type: "bytes32" }] },
  { type: "error", name: "NotBridge", inputs: [{ name: "caller", type: "address" }] },
  { type: "error", name: "EIP3009InvalidSignature", inputs: [] },
  { type: "error", name: "EIP3009AuthorizationExpired", inputs: [{ name: "validBefore", type: "uint256" }] },
  { type: "error", name: "EIP3009AuthorizationNotYetValid", inputs: [{ name: "validAfter", type: "uint256" }] },
  {
    type: "error",
    name: "EIP3009AuthorizationUsedOrCanceled",
    inputs: [
      { name: "authorizer", type: "address" },
      { name: "nonce", type: "bytes32" },
    ],
  },
  {
    type: "error",
    name: "ERC20InsufficientBalance",
    inputs: [
      { name: "sender", type: "address" },
      { name: "balance", type: "uint256" },
      { name: "needed", type: "uint256" },
    ],
  },
] as const;

/** Max EIP-712 name length accepted by the factory (OpenZeppelin ShortString). */
export const MAX_TOKEN_NAME_BYTES = 31;
/** Max bridge-out destination length accepted by the token. */
export const MAX_DESTINATION_BYTES = 2048;
/** rgbAssetId used for bitcoin. */
export const BTC_ASSET_ID = "btc";

