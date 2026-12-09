import { createHash } from "node:crypto";
import { bech32, bech32m, createBase58check } from "@scure/base";
import type { BitcoinNetwork } from "../rln/types.js";

const base58check = createBase58check((data: Uint8Array) => createHash("sha256").update(data).digest());

const HRP: Record<BitcoinNetwork, string> = {
  Mainnet: "bc",
  Testnet: "tb",
  Testnet4: "tb",
  Signet: "tb",
  SignetCustom: "tb",
  Regtest: "bcrt",
};

const P2PKH_VERSION: Record<"main" | "test", number> = { main: 0x00, test: 0x6f };
const P2SH_VERSION: Record<"main" | "test", number> = { main: 0x05, test: 0xc4 };

export type AddressCheck = { ok: true; scriptPubKey: Buffer; type: "p2pkh" | "p2sh" | "p2wpkh" | "p2wsh" | "p2tr" | "witness_unknown" } | { ok: false; reason: string };

/** Decode a Bitcoin address for the given network into its output script. */
export function addressToScript(address: string, network: BitcoinNetwork): AddressCheck {
  const a = address.trim();
  if (a.length < 14 || a.length > 100) return { ok: false, reason: "bad length" };
  const hrp = HRP[network];
  const lower = a.toLowerCase();
  if (lower.startsWith(`${hrp}1`)) {
    if (a !== lower && a !== a.toUpperCase()) return { ok: false, reason: "mixed case" };
    for (const codec of [bech32, bech32m]) {
      try {
        const dec = codec.decode(lower as `${string}1${string}`, 90);
        if (dec.prefix !== hrp) continue;
        const [version, ...rest] = dec.words;
        if (version === undefined || version > 16) return { ok: false, reason: "bad witness version" };
        if ((version === 0) !== (codec === bech32)) continue; // v0 uses bech32, v1+ bech32m (BIP350)
        const program = Buffer.from(codec.fromWords(rest));
        if (program.length < 2 || program.length > 40) return { ok: false, reason: "bad program length" };
        if (version === 0 && program.length !== 20 && program.length !== 32) return { ok: false, reason: "bad v0 program length" };
        const opVersion = version === 0 ? 0x00 : 0x50 + version;
        const script = Buffer.concat([Buffer.from([opVersion, program.length]), program]);
        const type = version === 0 ? (program.length === 20 ? "p2wpkh" : "p2wsh") : version === 1 && program.length === 32 ? "p2tr" : "witness_unknown";
        return { ok: true, scriptPubKey: script, type };
      } catch {
        // try the other checksum
      }
    }
    return { ok: false, reason: "invalid bech32 address" };
  }
  if (network === "Regtest" && lower.startsWith("tb1")) return { ok: false, reason: "testnet address on regtest" };
  try {
    const payload = Buffer.from(base58check.decode(a));
    if (payload.length !== 21) return { ok: false, reason: "bad base58 payload" };
    const net = network === "Mainnet" ? "main" : "test";
    const hash = payload.subarray(1);
    if (payload[0] === P2PKH_VERSION[net]) return { ok: true, scriptPubKey: Buffer.concat([Buffer.from([0x76, 0xa9, 0x14]), hash, Buffer.from([0x88, 0xac])]), type: "p2pkh" };
    if (payload[0] === P2SH_VERSION[net]) return { ok: true, scriptPubKey: Buffer.concat([Buffer.from([0xa9, 0x14]), hash, Buffer.from([0x87])]), type: "p2sh" };
    return { ok: false, reason: "address is for a different network" };
  } catch {
    return { ok: false, reason: "not a valid address for this network" };
  }
}

export function isBtcAddressLike(s: string): boolean {
  return /^(bc1|tb1|bcrt1|[123mn])[a-zA-HJ-NP-Z0-9]{13,}$/i.test(s.trim());
}

