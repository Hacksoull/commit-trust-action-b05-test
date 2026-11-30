import { domainToASCII } from 'node:url';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^[a-z]{2,63}$|^xn--[a-z0-9-]{2,59}$/;

export interface ParsedDomain {
  /** Lowercase ASCII (punycode) form. */
  ascii: string;
  /** Form as supplied, trimmed. */
  input: string;
}

/**
 * Strict domain validation. Rejects whitespace, control characters, trailing
 * dots beyond one, empty labels, overlong labels/domains, numeric-only TLDs and
 * unicode that cannot be converted to punycode.
 */
export function parseDomain(input: string): ParsedDomain {
  if (typeof input !== 'string') throw new Error('domain must be a string');
  const trimmed = input;
  if (trimmed !== trimmed.trim()) throw new Error('domain must not contain surrounding whitespace');
  if (trimmed.length === 0 || trimmed.length > 254) throw new Error('domain length is invalid');
  if (/[\s\u0000-\u001f\u007f/\\@:?#[\]<>"'`]/.test(trimmed)) throw new Error('domain contains forbidden characters');
  const withoutRoot = trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
  if (withoutRoot.length === 0 || withoutRoot.length > 253) throw new Error('domain length is invalid');
  const ascii = domainToASCII(withoutRoot).toLowerCase();
  if (!ascii) throw new Error('domain is not a valid internationalised domain name');
  const labels = ascii.split('.');
  if (labels.length < 2) throw new Error('domain must contain at least one dot');
  for (const label of labels) {
    if (!LABEL.test(label)) throw new Error(`invalid domain label: ${label}`);
  }
  const tld = labels[labels.length - 1];
  if (!tld || !TLD.test(tld)) throw new Error('domain has an invalid top-level domain');
  return { ascii, input: trimmed };
}

export function isValidDomain(input: string): boolean {
  try {
    parseDomain(input);
    return true;
  } catch {
    return false;
  }
}

export function normalizeDomainOrNull(input: string): string | null {
  try {
    return parseDomain(input).ascii;
  } catch {
    return null;
  }
}

/**
 * Safe domain matching.
 *
 * allowSubdomains=false: only the exact domain matches, so
 * `acme.com.attacker.example` can never match `acme.com`.
 * allowSubdomains=true: `mail.acme.com` matches `acme.com`, but the match is on
 * a label boundary, never a raw string suffix.
 */
export function domainMatches(candidate: string, allowed: string, allowSubdomains: boolean): boolean {
  const candidateDomain = normalizeDomainOrNull(candidate);
  const allowedDomain = normalizeDomainOrNull(allowed);
  if (!candidateDomain || !allowedDomain) return false;
  if (candidateDomain === allowedDomain) return true;
  return allowSubdomains && candidateDomain.endsWith(`.${allowedDomain}`);
}

/** Return the configured base domain that a candidate matches, or null. */
export function matchAllowedDomain(candidate: string, allowed: readonly string[], allowSubdomains: boolean): string | null {
  for (const allowedDomain of allowed) {
    if (domainMatches(candidate, allowedDomain, allowSubdomains)) return normalizeDomainOrNull(allowedDomain) ?? allowedDomain;
  }
  return null;
}
