/**
 * Default Base RPC. openzoo commit 477c714, 2026-09-22, mac2 ~/oz/openzoo-shim.
 * mainnet.base.org was timing out balance reads; the public node is the default.
 * OPENZOO_BASE_RPC still overrides it. No API key is embedded.
 */
export const DEFAULT_BASE_RPC = "https://base-rpc.publicnode.com";

export function baseRpcUrl(env = {}) {
  return env.OPENZOO_BASE_RPC || DEFAULT_BASE_RPC;
}
