import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Validates the raw `Idempotency-Key` header value and returns it.
 * Throws 400 when it is missing, duplicated or malformed.
 */
export function parseIdempotencyKey(
  raw: string | string[] | undefined,
): string {
  if (raw === undefined || Array.isArray(raw) || raw.trim() === '') {
    throw new BadRequestException('Idempotency-Key header is required.');
  }
  const key = raw.trim();
  if (!IDEMPOTENCY_KEY_REGEX.test(key)) {
    throw new BadRequestException(
      'Idempotency-Key must be 8-64 characters: letters, digits, "_" or "-".',
    );
  }
  return key;
}

/**
 * Stable sha256 hex digest of the parts that define a request. Parts are
 * JSON-encoded so that field boundaries cannot be forged ("a|b" + "c" vs "a" + "b|c").
 */
export function hashRequest(...parts: Array<string | number | null>): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
