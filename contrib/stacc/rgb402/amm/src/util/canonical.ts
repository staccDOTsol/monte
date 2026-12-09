import { createHash } from "node:crypto";

// Same RFC 8785 (JCS) canonical JSON as host/src/canonical.ts, so hashes the
// amm produces (event log, state digest, pool ids) are reproducible by the host
// and by outside verifiers. bigint is not JSON: callers convert amounts to
// decimal strings with `jsonSafe` first.
export function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new Error("canonicalize: non-finite number");
      return JSON.stringify(value);
    case "string":
      return JSON.stringify(value);
    case "bigint":
      throw new Error("canonicalize: bigint not allowed, encode amounts as decimal strings");
    case "object": {
      if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
    }
    default:
      throw new Error(`canonicalize: unsupported type ${typeof value}`);
  }
}

/** Deep-convert bigint to decimal strings and Maps to plain objects (sorted later by canonicalize). */
export function jsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString(10);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value instanceof Map) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of value) out[String(k)] = jsonSafe(v);
    return out;
  }
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) out[k] = jsonSafe(v);
  }
  return out;
}

export function canonicalJson(value: unknown): string {
  return canonicalize(jsonSafe(value));
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sha256(data: string | Uint8Array): Buffer {
  return createHash("sha256").update(data).digest();
}

/** JSON.stringify that encodes bigint as decimal strings (HTTP responses, storage). */
export function stringifyBig(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString(10) : v));
}

