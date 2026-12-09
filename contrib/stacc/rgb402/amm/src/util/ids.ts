import { randomBytes } from "node:crypto";
import { sha256Hex } from "./canonical.js";

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}

/** Bearer secret handed to the requester; only its hash is stored. */
export function newClaimToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString("base64url");
  return { token, hash: sha256Hex(token) };
}

export function checkClaimToken(token: unknown, hash: string | null | undefined): boolean {
  if (typeof token !== "string" || !hash) return false;
  return sha256Hex(token) === hash;
}

