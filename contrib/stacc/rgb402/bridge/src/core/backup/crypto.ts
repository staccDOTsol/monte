import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * AES-256-GCM sealing for data that leaves the TEE (RLN backups, the RLN mnemonic on the data
 * volume). The 32-byte root key comes from the TEE (path "rgb402/backup"); each purpose gets its
 * own HKDF-SHA256 subkey and the purpose is also bound as AAD.
 *
 * Format: "R4B1" (4) | iv (12) | ciphertext | tag (16)
 */
const MAGIC = Buffer.from("R4B1");

export type SealPurpose = "rln-backup" | "rln-mnemonic";

export function deriveSubkey(rootKey: Uint8Array, purpose: SealPurpose): Buffer {
  if (rootKey.length < 32) throw new Error("backup root key must be at least 32 bytes");
  return Buffer.from(hkdfSync("sha256", rootKey, Buffer.from("rgb402/backup/v1"), Buffer.from(purpose), 32));
}

export function seal(rootKey: Uint8Array, purpose: SealPurpose, plaintext: Uint8Array): Buffer {
  const key = deriveSubkey(rootKey, purpose);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`rgb402:${purpose}`));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([MAGIC, iv, ct, cipher.getAuthTag()]);
}

export function open(rootKey: Uint8Array, purpose: SealPurpose, sealed: Uint8Array): Buffer {
  const buf = Buffer.from(sealed);
  if (buf.length < 4 + 12 + 16 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error("not an rgb402 sealed blob");
  const key = deriveSubkey(rootKey, purpose);
  const iv = buf.subarray(4, 16);
  const tag = buf.subarray(buf.length - 16);
  const ct = buf.subarray(16, buf.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(`rgb402:${purpose}`));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

