/**
 * Amount handling. All amounts are bigint in base units end to end; there is no floating point
 * anywhere on a value path. RGB amounts are u64, so every Bitcoin-side amount must fit in u64.
 * Wrapped tokens use the RGB precision as ERC-20 decimals, so base units are identical on both
 * sides and no conversion is ever needed (BTC: sats with 8 decimals; USDC mirror: 6 decimals).
 */

export const U64_MAX = (1n << 64n) - 1n;
export const UINT256_MAX = (1n << 256n) - 1n;

export class AmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmountError";
  }
}

/**
 * Parse a user supplied amount in base units. Accepts a decimal integer string or a safe JS integer.
 * Rejects fractions, exponents, signs, leading zeros (except "0"), and values outside (0, max].
 */
export function parseBaseUnits(input: unknown, max: bigint = U64_MAX, field = "amount"): bigint {
  let text: string;
  if (typeof input === "bigint") text = input.toString();
  else if (typeof input === "number") {
    if (!Number.isSafeInteger(input)) throw new AmountError(`${field} must be an integer in base units (use a string for large values)`);
    text = String(input);
  } else if (typeof input === "string") text = input.trim();
  else throw new AmountError(`${field} is required (integer base units, as a string)`);

  if (!/^(0|[1-9]\d*)$/.test(text)) throw new AmountError(`${field} must be a non-negative integer in base units`);
  if (text.length > 80) throw new AmountError(`${field} is too large`);
  const value = BigInt(text);
  if (value <= 0n) throw new AmountError(`${field} must be greater than zero`);
  if (value > max) throw new AmountError(`${field} exceeds the maximum of ${max}`);
  return value;
}

/** ceil(a * bps / 10000) for non-negative values. */
export function bpsCeil(amount: bigint, bps: bigint): bigint {
  if (amount < 0n || bps < 0n) throw new AmountError("negative value in bpsCeil");
  return (amount * bps + 9999n) / 10000n;
}

/** Interpret an RLN integer field (bigint after parseJsonBig, or a plain number in tests). */
export function big(value: bigint | number | null | undefined): bigint {
  if (value === null || value === undefined) return 0n;
  if (typeof value === "bigint") return value;
  if (!Number.isSafeInteger(value)) throw new AmountError(`unsafe integer ${value}`);
  return BigInt(value);
}

/** Small integer fields (precision, timestamps, heights) as number. */
export function small(value: bigint | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === "bigint" ? Number(value) : value;
  if (!Number.isSafeInteger(n)) throw new AmountError(`value ${value} does not fit a safe integer`);
  return n;
}

/** Format base units with decimals for display only (never parsed back). */
export function formatUnits(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString();
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const s = abs.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, -decimals);
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

