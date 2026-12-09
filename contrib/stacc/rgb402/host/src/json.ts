// Lossless JSON for the RLN REST API. RLN amounts are u64 and can exceed
// Number.MAX_SAFE_INTEGER, so integers must never round-trip through a double.
// Same technique as bridge/src/core/json.ts (reviver `context.source`, and
// JSON.rawJSON for output; Node >= 21), with one extra mode so existing
// modules that expect plain numbers keep working:
//   "safe":   integer literals that fit a double exactly stay numbers, larger
//             ones become bigint (lossless, backward compatible)
//   "bigint": every integer literal becomes a bigint (the bridge's convention)

type ReviverContext = { source?: string };
interface JsonWithRaw {
  rawJSON(text: string): unknown;
  parse(text: string, reviver: (key: string, value: unknown, context?: ReviverContext) => unknown): unknown;
}
const J = JSON as unknown as JsonWithRaw;
const INTEGER_LITERAL = /^-?\d+$/;

export type IntMode = "safe" | "bigint";

export function parseJsonLossless(text: string, mode: IntMode = "safe"): unknown {
  return J.parse(text, (_key, value, context) => {
    if (typeof value !== "number" || context?.source === undefined || !INTEGER_LITERAL.test(context.source)) return value;
    if (mode === "bigint") return BigInt(context.source);
    return Number.isSafeInteger(value) ? value : BigInt(context.source);
  });
}

// bigint -> raw JSON number (RLN expects numbers, not strings).
export function stringifyJsonLossless(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? J.rawJSON(v.toString()) : v));
}

// For host API responses and the hash-chained log: bigint -> decimal string.
export function jsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = jsonSafe(v);
    return out;
  }
  return value;
}

