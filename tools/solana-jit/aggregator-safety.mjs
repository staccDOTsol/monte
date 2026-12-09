import { timingSafeEqual } from 'node:crypto';

export function adminRouteAccess(enabled, secret, authorization) {
  if (enabled !== '1' || !secret) return 'disabled';
  const actual = Buffer.from(authorization ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected)
    ? 'authorized' : 'unauthorized';
}

export function parseHouseSwapAmount(amountHuman, decimals) {
  if (!Number.isInteger(decimals) || decimals < 1 || decimals > 18) {
    throw new Error('unknown input token decimals');
  }
  const text = typeof amountHuman === 'string' ? amountHuman : String(amountHuman);
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
    throw new Error('amount must be a plain positive decimal');
  }
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) throw new Error('amount has too many decimal places');
  const unit = 10n ** BigInt(decimals);
  const amount = BigInt(whole) * unit + BigInt(fraction.padEnd(decimals, '0'));
  if (amount <= 0n || amount > unit / 2n) {
    throw new Error('amount out of range (maximum 0.5 input token)');
  }
  return amount;
}

