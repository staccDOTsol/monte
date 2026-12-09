import type { Address, Hex, PublicClient, TransactionSerializableEIP1559 } from "viem";

/**
 * What the bridge needs from Base. In standalone mode this is a viem public client plus the
 * TEE-derived local account; when mounted by the host it is the host's policy-gated wallet.
 */
export interface EvmPort {
  chainId: number;
  /** The bridge EOA: the only privileged address on the contracts. */
  account: Address;
  publicClient: PublicClient;
  /** Sign a fully prepared EIP-1559 transaction from `account`. */
  signTransaction(tx: TransactionSerializableEIP1559): Promise<Hex>;
}

export function caip2(chainId: number): `eip155:${number}` {
  return `eip155:${chainId}`;
}

