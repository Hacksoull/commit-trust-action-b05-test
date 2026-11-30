import { parseDomain } from './domain.js';

export interface ParsedEmail {
  /** Normalised `local@ascii-domain`. */
  address: string;
  local: string;
  domain: string;
  /**
   * The domain exactly as written by the author, lowercased. Differs from
   * `domain` only for internationalised domains.
   */
  rawDomain: string;
}

const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;

/**
 * Parse an email address for security decisions. This intentionally rejects
 * display-name forms, quoted local parts, comments, multiple addresses and any
 * non-ASCII local part: commit metadata is attacker-controlled and ambiguity is
 * a vulnerability, not a feature.
 */
export function parseEmail(input: string): ParsedEmail {
  if (typeof input !== 'string') throw new Error('email must be a string');
  if (input.length === 0 || input.length > 254) throw new Error('email length is invalid');
  if (/[\s\u0000-\u001f\u007f]/.test(input)) throw new Error('email contains whitespace or control characters');
  if (input.includes(',')) throw new Error('email contains a comma');
  const at = input.lastIndexOf('@');
  if (at <= 0 || at === input.length - 1) throw new Error('email must contain a local part and a domain');
  const local = input.slice(0, at);
  const rawDomain = input.slice(at + 1);
  if (local.includes('@')) throw new Error('email contains more than one @');
  if (local.length > 64) throw new Error('email local part is too long');
  if (!LOCAL.test(local)) throw new Error('email local part is not valid');
  const domain = parseDomain(rawDomain).ascii;
  return { address: `${local}@${domain}`, local, domain, rawDomain: rawDomain.toLowerCase() };
}

export function isValidEmail(input: string): boolean {
  try {
    parseEmail(input);
    return true;
  } catch {
    return false;
  }
}

export function emailDomain(input: string): string | null {
  try {
    return parseEmail(input).domain;
  } catch {
    return null;
  }
}

/** Redact the local part of an address for shareable output. */
export function redactEmail(input: string): string {
  const at = input.lastIndexOf('@');
  if (at <= 0) return '***';
  return `***@${input.slice(at + 1)}`;
}

/**
 * GitHub noreply addresses: `12345+login@users.noreply.github.com` and the
 * legacy `login@users.noreply.github.com`. GitHub links these to the account
 * without proving control of an external domain.
 */
export function isGitHubNoreply(address: string): boolean {
  try {
    const parsed = parseEmail(address);
    return parsed.domain === 'users.noreply.github.com';
  } catch {
    return false;
  }
}
