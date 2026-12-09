/**
 * Build-time Permit2 allowlist rows. x402-tokens commit 985aa26, 2026-09-20,
 * mac2 ~/oz/x402-tokens, scripts migrate-token-base.cjs and migrate-token-rh2.cjs.
 * No-op until the address is provided. Nothing here is a key.
 */
const ADDR = /^0x[0-9a-fA-F]{40}$/;

export function addPermit2Asset(config, chainId, row) {
  const current = config.assetsByChainId[chainId] || [];
  const list = current.filter((a) => a.address.toLowerCase() !== row.address.toLowerCase());
  list.push(row);
  config.assetsByChainId[chainId] = list;
  return config;
}

export function rowFromEnv(env, { addressEnv, decimalsEnv, symbolEnv, symbolDefault, chainId }) {
  const addr = String(env[addressEnv] || "").trim();
  if (!ADDR.test(addr)) return null;
  return {
    chainId,
    row: {
      address: addr,
      symbol: env[symbolEnv] || symbolDefault,
      decimals: Number(env[decimalsEnv] || 18),
      mode: "permit2",
    },
  };
}

export function migrateBaseToken(config, env) {
  const parsed = rowFromEnv(env, { addressEnv: "BASE_TOKEN", decimalsEnv: "BASE_TOKEN_DECIMALS", symbolEnv: "BASE_TOKEN_SYMBOL", symbolDefault: "TOKEN", chainId: "8453" });
  if (!parsed) return { skipped: true, config };
  return { skipped: false, config: addPermit2Asset(config, "8453", parsed.row) };
}

export function migrateRhToken2(config, env) {
  const parsed = rowFromEnv(env, { addressEnv: "RH_TOKEN2", decimalsEnv: "RH_TOKEN2_DECIMALS", symbolEnv: "RH_TOKEN2_SYMBOL", symbolDefault: "TOKEN", chainId: "4663" });
  if (!parsed) return { skipped: true, config };
  return { skipped: false, config: addPermit2Asset(config, "4663", parsed.row) };
}
