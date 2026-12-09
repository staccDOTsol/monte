/** Chain IO lived in the private x402-tokens tree and was not part of the unpushed patch.
 *  The tested flush paths return before these are called. */
export function addressOf(_pk: string): string {
  throw new Error("evmtx is not part of this export");
}
export function rpcCall<T>(_rpc: string, _method: string, _params: unknown[]): Promise<T> {
  throw new Error("evmtx is not part of this export");
}
export function sendAndWait(
  _rpc: string,
  _tx: unknown,
  _pk: string,
): Promise<{ status?: string; hash: string } | undefined> {
  throw new Error("evmtx is not part of this export");
}
export function selector(_sig: string): string {
  throw new Error("evmtx is not part of this export");
}
export function word(v: string | bigint | number): string {
  const hex = typeof v === "string" ? v.replace(/^0x/i, "") : BigInt(v).toString(16);
  return hex.padStart(64, "0");
}
export type TxRequest = Record<string, unknown>;
