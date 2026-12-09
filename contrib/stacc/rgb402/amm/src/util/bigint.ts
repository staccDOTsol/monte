// bigint-only arithmetic helpers. Nothing in the pool engine touches JS numbers
// for amounts, prices or liquidity.

export const U64_MAX = (1n << 64n) - 1n;
export const U128_MAX = (1n << 128n) - 1n;
export const U256_MAX = (1n << 256n) - 1n;

export class MathError extends Error {
  constructor(public readonly code: string, message?: string) {
    super(message ?? code);
    this.name = "MathError";
  }
}

export function assertU64(x: bigint, what = "value"): bigint {
  if (x < 0n || x > U64_MAX) throw new MathError("U64_OVERFLOW", `${what} out of u64 range: ${x}`);
  return x;
}

export function assertU128(x: bigint, what = "value"): bigint {
  if (x < 0n || x > U128_MAX) throw new MathError("U128_OVERFLOW", `${what} out of u128 range: ${x}`);
  return x;
}

export function assertNonNeg(x: bigint, what = "value"): bigint {
  if (x < 0n) throw new MathError("NEGATIVE", `${what} is negative: ${x}`);
  return x;
}

/** Floor division for non-negative operands (JS bigint `/` truncates toward zero). */
export function floorDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new MathError("DIV_ZERO");
  if (a < 0n || b < 0n) throw new MathError("NEGATIVE", "floorDiv expects non-negative operands");
  return a / b;
}

/** Ceiling division for non-negative operands. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new MathError("DIV_ZERO");
  if (a < 0n || b < 0n) throw new MathError("NEGATIVE", "ceilDiv expects non-negative operands");
  const q = a / b;
  return q * b === a ? q : q + 1n;
}

/** Integer square root, floor(sqrt(n)), Newton iteration. */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new MathError("NEGATIVE", "isqrt of negative");
  if (n < 2n) return n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) break;
    x = y;
  }
  while (x * x > n) x -= 1n;
  while ((x + 1n) * (x + 1n) <= n) x += 1n;
  return x;
}

export function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

/** Two's-complement wrapping to `bits` (u128 fee growth accumulators wrap like Rust's wrapping_add). */
export function wrapU(x: bigint, bits: bigint): bigint {
  const m = 1n << bits;
  const r = x % m;
  return r < 0n ? r + m : r;
}

export function wrappingAdd128(a: bigint, b: bigint): bigint {
  return wrapU(a + b, 128n);
}

export function wrappingSub128(a: bigint, b: bigint): bigint {
  return wrapU(a - b, 128n);
}

export function wrappingAdd64(a: bigint, b: bigint): bigint {
  return wrapU(a + b, 64n);
}

/** Parse a decimal string or bigint into a non-negative bigint, rejecting anything else. */
export function parseAmount(v: unknown, what = "amount"): bigint {
  if (typeof v === "bigint") return assertNonNeg(v, what);
  if (typeof v === "string" && /^\d{1,78}$/.test(v)) return BigInt(v);
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  throw new MathError("BAD_AMOUNT", `${what} must be a non-negative integer (decimal string)`);
}

