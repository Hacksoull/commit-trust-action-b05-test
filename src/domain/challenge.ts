import { randomBytes, timingSafeEqual } from 'node:crypto';
import { parseDomain } from '../lib/domain.js';

export const DEFAULT_RECORD_PREFIX = '_commit-trust';
export const DEFAULT_VALUE_PREFIX = 'commit-trust-verification';
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

/** 256 bits of CSPRNG entropy, base64url encoded (43 characters). */
export function generateChallengeToken(): string {
  return randomBytes(32).toString('base64url');
}

export function challengeRecordName(domain: string, recordPrefix = DEFAULT_RECORD_PREFIX): string {
  const ascii = parseDomain(domain).ascii;
  if (!/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(recordPrefix)) {
    throw new Error('record prefix is not a valid DNS label');
  }
  return `${recordPrefix}.${ascii}`;
}

export function challengeValue(token: string, valuePrefix = DEFAULT_VALUE_PREFIX): string {
  if (!TOKEN_PATTERN.test(token)) throw new Error('challenge token must be 32-128 base64url characters');
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(valuePrefix)) throw new Error('value prefix is not valid');
  return `${valuePrefix}=${token}`;
}

/** Constant-time comparison of two public challenge values. */
export function challengeEquals(observed: string, expected: string): boolean {
  const a = Buffer.from(observed, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Accepts a bare token or a full `prefix=token` value and returns the token. */
export function normalizeChallengeInput(value: string, valuePrefix = DEFAULT_VALUE_PREFIX): string {
  const trimmed = value.trim();
  const token = trimmed.startsWith(`${valuePrefix}=`) ? trimmed.slice(valuePrefix.length + 1) : trimmed;
  if (!TOKEN_PATTERN.test(token)) throw new Error('challenge value must be a 32-128 character token');
  return token;
}
