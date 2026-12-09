/**
 * JSON helpers that never lose integer precision.
 *
 * RLN amounts are u64 and can exceed Number.MAX_SAFE_INTEGER, so every integer literal in an RLN
 * response is parsed as a bigint (using the reviver `source` text, available in Node >= 21) and
 * every bigint in a request is serialized as a raw JSON number.
 */

type ReviverContext = { source?: string };
interface JsonWithRaw {
  rawJSON(text: string): unknown;
  parse(text: string, reviver: (key: string, value: unknown, context?: ReviverContext) => unknown): unknown;
}
const J = JSON as unknown as JsonWithRaw;

const INTEGER_LITERAL = /^-?\d+$/;

/** Parse JSON, turning every integer literal into a bigint. Floats stay numbers. */
export function parseJsonBig(text: string): unknown {
  return J.parse(text, (_key: string, value: unknown, context?: ReviverContext) => {
    if (typeof value === "number" && context?.source !== undefined && INTEGER_LITERAL.test(context.source)) {
      return BigInt(context.source);
    }
    return value;
  });
}

/** Stringify JSON, writing bigints as raw JSON numbers (not strings). */
export function stringifyJsonBig(value: unknown, space?: number): string {
  return JSON.stringify(
    value,
    (_key, v: unknown) => (typeof v === "bigint" ? J.rawJSON(v.toString()) : v),
    space,
  );
}

/** Stringify JSON for API responses, writing bigints as decimal strings (safe for any JS client). */
export function stringifyJsonApi(value: unknown, space?: number): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v), space);
}

/** Convert bigints to decimal strings recursively, for c.json() style responses. */
export function toApiJson<T>(value: T): unknown {
  return JSON.parse(stringifyJsonApi(value));
}

/**
 * Canonical JSON (RFC 8785 style for the value space we use): object keys sorted by UTF-16 code
 * units, no insignificant whitespace, bigints as decimal strings. Used for hashes that third parties
 * must be able to recompute (attestation report_data, journal events).
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("canonicalJson: non-finite number");
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  throw new Error(`canonicalJson: unsupported type ${typeof value}`);
}

