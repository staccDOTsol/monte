import { createHash } from "node:crypto";

export interface TxOutput {
  vout: number;
  value: bigint;
  scriptPubKey: Buffer;
}

export interface ParsedTx {
  txid: string;
  outputs: TxOutput[];
}

function sha256d(b: Uint8Array): Buffer {
  return createHash("sha256").update(createHash("sha256").update(b).digest()).digest();
}

class Reader {
  pos = 0;
  constructor(readonly buf: Buffer) {}
  take(n: number): Buffer {
    if (n < 0 || this.pos + n > this.buf.length) throw new Error("truncated transaction");
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  u8(): number {
    return this.take(1)[0]!;
  }
  varint(): number {
    const first = this.u8();
    if (first < 0xfd) return first;
    if (first === 0xfd) return this.take(2).readUInt16LE(0);
    if (first === 0xfe) return this.take(4).readUInt32LE(0);
    const v = this.take(8).readBigUInt64LE(0);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("varint too large");
    return Number(v);
  }
}

/**
 * Parse a raw transaction and compute its txid from the non-witness serialization. Because the
 * txid is recomputed here, raw bytes fetched from an untrusted indexer are self-authenticating:
 * callers compare the computed txid with the txid RLN reported.
 */
export function parseRawTx(hex: string): ParsedTx {
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) throw new Error("bad hex");
  const buf = Buffer.from(hex, "hex");
  const r = new Reader(buf);
  const version = r.take(4);
  let segwit = false;
  if (buf[r.pos] === 0x00 && buf[r.pos + 1] === 0x01) {
    segwit = true;
    r.take(2);
  }
  const insStart = r.pos;
  const nIn = r.varint();
  for (let i = 0; i < nIn; i++) {
    r.take(36);
    r.take(r.varint());
    r.take(4);
  }
  const nOut = r.varint();
  const outputs: TxOutput[] = [];
  for (let i = 0; i < nOut; i++) {
    const value = r.take(8).readBigUInt64LE(0);
    const script = Buffer.from(r.take(r.varint()));
    outputs.push({ vout: i, value, scriptPubKey: script });
  }
  const insOutsEnd = r.pos;
  if (segwit) {
    for (let i = 0; i < nIn; i++) {
      const items = r.varint();
      for (let j = 0; j < items; j++) r.take(r.varint());
    }
  }
  const locktime = r.take(4);
  if (r.pos !== buf.length) throw new Error("trailing bytes in transaction");
  const stripped = Buffer.concat([version, buf.subarray(insStart, insOutsEnd), locktime]);
  const txid = Buffer.from(sha256d(stripped)).reverse().toString("hex");
  return { txid, outputs };
}

