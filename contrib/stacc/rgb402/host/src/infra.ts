import { getAddress, isAddress, type Address } from "viem";
import type { ChainEnv } from "./rln.js";

// Host-level infrastructure settings: where things are, not what a covenant may
// do. They come from the host's environment (in the CVM: the compose file, so
// they are covered by the compose hash), are handed read-only to every module as
// ctx.infra, and are committed in the attested statement (/attestation), so a
// verifier sees which chain, factory, USDC, proxy and facilitator a covenant
// is bound to. Modules never read process.env themselves.
//
// The factory address is infra rather than ruleset because it cannot be known
// when a bridge ruleset is written: the factory is deployed with bridge = the
// covenant's derived EVM key, which is a function of the ruleset hash.

export interface EvmInfra {
  chainId: number;
  rpcUrl: string;
  factory?: Address;
  factoryDeployBlock?: string; // decimal
  usdc?: Address;
}

export interface ModuleInfra {
  codeVersion: string;
  publicUrl: string; // host base URL; a covenant's own base is `${publicUrl}/c/<id>`
  bitcoin: {
    network: ChainEnv["network"];
    syncMode: ChainEnv["syncMode"];
    indexerUrl: string;
    proxyEndpoint: string;
    esploraUrl?: string;
  };
  evm?: EvmInfra;
  x402: { facilitatorUrl: string; network?: `eip155:${number}` }; // facilitatorUrl may be "self"
}

export interface HostInfra extends ModuleInfra {
  chain: ChainEnv; // includes bitcoind credentials: never attested, never given to modules
}

function addr(env: NodeJS.ProcessEnv, k: string): Address | undefined {
  const v = env[k];
  if (!v) return undefined;
  if (!isAddress(v, { strict: false })) throw new Error(`env ${k} must be an EVM address`);
  return getAddress(v);
}

export function infraFromEnv(env: NodeJS.ProcessEnv = process.env): HostInfra {
  const chain: ChainEnv = {
    network: (env.BTC_NETWORK ?? "regtest") as ChainEnv["network"],
    syncMode: (env.LDK_SYNC ?? "BlockSync") as ChainEnv["syncMode"],
    bitcoindHost: env.BITCOIND_HOST ?? "127.0.0.1",
    bitcoindPort: Number(env.BITCOIND_PORT ?? 18443),
    bitcoindUser: env.BITCOIND_USER ?? "user",
    bitcoindPass: env.BITCOIND_PASS ?? "password",
    indexerUrl: env.INDEXER_URL ?? "127.0.0.1:50001",
    proxyEndpoint: env.PROXY_ENDPOINT ?? "rpc://127.0.0.1:3000/json-rpc",
  };
  const chainId = env.CHAIN_ID ? Number(env.CHAIN_ID) : undefined;
  if (chainId !== undefined && (!Number.isSafeInteger(chainId) || chainId <= 0)) throw new Error("env CHAIN_ID must be a positive integer");
  const evm: EvmInfra | undefined =
    chainId !== undefined && env.EVM_RPC_URL
      ? {
          chainId,
          rpcUrl: env.EVM_RPC_URL,
          factory: addr(env, "FACTORY_ADDRESS"),
          factoryDeployBlock: env.FACTORY_DEPLOY_BLOCK && /^\d+$/.test(env.FACTORY_DEPLOY_BLOCK) ? env.FACTORY_DEPLOY_BLOCK : undefined,
          usdc: addr(env, "USDC_ADDRESS"),
        }
      : undefined;
  const port = Number(env.PORT ?? 4020);
  return {
    chain,
    codeVersion: env.CODE_VERSION ?? "dev",
    publicUrl: (env.PUBLIC_URL ?? `http://127.0.0.1:${port}`).replace(/\/+$/, ""),
    bitcoin: {
      network: chain.network,
      syncMode: chain.syncMode,
      indexerUrl: chain.indexerUrl,
      proxyEndpoint: chain.proxyEndpoint,
      esploraUrl: env.ESPLORA_URL || undefined,
    },
    evm,
    x402: {
      facilitatorUrl: env.X402_FACILITATOR_URL ?? "https://x402.org/facilitator",
      network: (env.X402_NETWORK as `eip155:${number}` | undefined) ?? (chainId ? `eip155:${chainId}` : undefined),
    },
  };
}

// What modules see: everything except bitcoind credentials.
export function moduleInfra(h: HostInfra): ModuleInfra {
  const { chain: _secret, ...rest } = h;
  return Object.freeze(structuredClone(rest));
}

// What goes into the attested statement (no credentials; RPC URLs are included
// because a lying RPC is part of the trust surface a verifier should see).
export function attestedInfra(h: HostInfra) {
  return {
    bitcoin: {
      network: h.bitcoin.network,
      ldk_sync: h.bitcoin.syncMode,
      indexer_url: h.bitcoin.indexerUrl,
      proxy_endpoint: h.bitcoin.proxyEndpoint,
      esplora_url: h.bitcoin.esploraUrl ?? null,
      bitcoind: h.bitcoin.syncMode === "BlockSync" ? `${h.chain.bitcoindHost}:${h.chain.bitcoindPort}` : null,
    },
    evm: h.evm
      ? {
          chain_id: h.evm.chainId,
          rpc_url: h.evm.rpcUrl,
          factory: h.evm.factory ?? null,
          factory_deploy_block: h.evm.factoryDeployBlock ?? null,
          usdc: h.evm.usdc ?? null,
        }
      : null,
    x402: { facilitator_url: h.x402.facilitatorUrl, network: h.x402.network ?? null },
    public_url: h.publicUrl,
  };
}

