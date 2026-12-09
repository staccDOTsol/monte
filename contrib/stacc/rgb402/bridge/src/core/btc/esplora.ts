import { parseRawTx, type ParsedTx } from "./tx.js";

/**
 * Raw transaction source used only to attribute on-chain BTC deposits to deposit addresses (RLN's
 * API reports incoming wallet transactions but not which address they paid). The returned bytes
 * are verified against the txid RLN reported, so the indexer cannot forge or alter a transaction.
 */
export interface RawTxSource {
  getVerifiedTx(txid: string): Promise<ParsedTx>;
}

export class EsploraRawTxSource implements RawTxSource {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async getVerifiedTx(txid: string): Promise<ParsedTx> {
    if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error("bad txid");
    const res = await this.fetchImpl(`${this.baseUrl}/tx/${txid}/hex`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`esplora /tx/${txid}/hex -> ${res.status}`);
    const parsed = parseRawTx((await res.text()).trim());
    if (parsed.txid !== txid) throw new Error(`esplora returned a transaction with txid ${parsed.txid}, expected ${txid}`);
    return parsed;
  }
}

