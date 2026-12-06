import { BadRequestException } from '@nestjs/common';
import { hashRequest, parseIdempotencyKey } from './idempotency';

describe('idempotency utils', () => {
  describe('parseIdempotencyKey', () => {
    it('returns a valid key (trimmed)', () => {
      expect(parseIdempotencyKey(' 3f2b9c1e-aaaa-bbbb ')).toBe(
        '3f2b9c1e-aaaa-bbbb',
      );
    });

    it.each([undefined, '', '   ', ['a1234567', 'b1234567'], 'short', 'bad key!!', 'x'.repeat(65)])(
      'rejects %p',
      (v) => {
        expect(() => parseIdempotencyKey(v as any)).toThrow(
          BadRequestException,
        );
      },
    );
  });

  describe('hashRequest', () => {
    it('is deterministic', () => {
      expect(hashRequest(1, '10.00', 'addr', null)).toBe(
        hashRequest(1, '10.00', 'addr', null),
      );
    });

    it('differs when any part differs', () => {
      expect(hashRequest(1, '10.00', 'a', null)).not.toBe(
        hashRequest(1, '10.01', 'a', null),
      );
      expect(hashRequest(1, '10.00', 'a', null)).not.toBe(
        hashRequest(1, '10.00', 'a', 'msg'),
      );
    });

    it('cannot be forged across field boundaries', () => {
      expect(hashRequest('a|b', 'c')).not.toBe(hashRequest('a', 'b|c'));
    });

    it('returns 64 hex chars', () => {
      expect(hashRequest('x')).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
