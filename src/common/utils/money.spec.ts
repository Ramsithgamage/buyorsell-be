import {
  compareMoney,
  fromCents,
  isValidMoney,
  normalizeMoney,
  toCents,
} from './money';

describe('money utils', () => {
  it('converts to cents without float error', () => {
    expect(toCents('0.10') + toCents('0.20')).toBe(30n);
    expect(toCents('19.99')).toBe(1999n);
    expect(toCents('5')).toBe(500n);
    expect(toCents('5.5')).toBe(550n);
  });

  it('round-trips and normalizes', () => {
    expect(fromCents(toCents('1234.5'))).toBe('1234.50');
    expect(normalizeMoney('7')).toBe('7.00');
    expect(fromCents(5n)).toBe('0.05');
  });

  it('accepts the DECIMAL(12,2) boundary', () => {
    expect(isValidMoney('9999999999.99')).toBe(true);
  });

  it.each(['', '1.234', '-1', '1e3', '.5', '1.', 'abc', '12345678901.00'])(
    'rejects %p',
    (v) => {
      expect(isValidMoney(v)).toBe(false);
      expect(() => toCents(v)).toThrow(RangeError);
    },
  );

  it('rejects non-strings', () => {
    expect(isValidMoney(10)).toBe(false);
    expect(isValidMoney(null)).toBe(false);
  });

  it('compares amounts', () => {
    expect(compareMoney('10.00', '9.99')).toBe(1);
    expect(compareMoney('10', '10.00')).toBe(0);
    expect(compareMoney('1.50', '1.51')).toBe(-1);
  });

  it('rejects negative cents', () => {
    expect(() => fromCents(-1n)).toThrow(RangeError);
  });
});
