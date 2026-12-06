/**
 * Money helpers for DECIMAL(12, 2) columns.
 *
 * TypeORM returns DECIMAL values as strings. Amounts are kept as strings at the
 * API/entity boundary and compared as integer cents (bigint) so that no
 * floating-point arithmetic is ever involved.
 */

/** Up to 10 integer digits and at most 2 decimals => fits DECIMAL(12, 2). */
export const MONEY_REGEX = /^\d{1,10}(\.\d{1,2})?$/;

export function isValidMoney(value: unknown): value is string {
  return typeof value === 'string' && MONEY_REGEX.test(value);
}

/** Converts a money string (e.g. "12.5") to integer cents (1250n). */
export function toCents(value: string): bigint {
  if (!isValidMoney(value)) {
    throw new RangeError(`Invalid money amount: ${String(value)}`);
  }
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
}

/** Converts integer cents back to a canonical 2-decimal string. */
export function fromCents(cents: bigint): string {
  if (cents < 0n) {
    throw new RangeError('Money amount cannot be negative.');
  }
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, '0');
  return `${whole}.${frac}`;
}

/** Canonical form: "12.5" -> "12.50". Throws on invalid input. */
export function normalizeMoney(value: string): string {
  return fromCents(toCents(value));
}

/** Returns -1, 0 or 1 comparing two money strings. */
export function compareMoney(a: string, b: string): -1 | 0 | 1 {
  const x = toCents(a);
  const y = toCents(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
