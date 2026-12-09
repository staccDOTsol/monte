/** Base-side helpers lived in the private x402-tokens tree. */
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export function bridgeRecipient(_env: NodeJS.ProcessEnv = process.env): string {
  throw new Error("bridge helpers are not part of this export");
}
export async function baseUsdcBalance(
  _rpc: string,
  _who: string,
  _fetchFn: typeof fetch,
): Promise<number | null> {
  throw new Error("bridge helpers are not part of this export");
}
export function baseFloorUsd(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.X402_BASE_FLOOR_USD || 5);
  return Number.isFinite(n) && n > 0 ? n : 5;
}
