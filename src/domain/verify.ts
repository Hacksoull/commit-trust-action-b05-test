import { challengeEquals, challengeRecordName, challengeValue } from './challenge.js';
import { classifyDnsError, type DnsResolver } from './dns.js';
import type { DomainEvaluation, DomainStatus } from '../types.js';
import type { CommitTrustPolicy } from '../config/types.js';
import type { Logger } from '../logger.js';

export interface DomainVerifierOptions {
  resolver: DnsResolver;
  policy: CommitTrustPolicy;
  logger: Logger;
}

const MAX_REPORTED_RECORDS = 10;
const MAX_REPORTED_VALUE_LENGTH = 255;

/**
 * Per-run DNS verification cache. Each distinct domain is looked up once,
 * regardless of how many commits mention it.
 */
export class DomainVerifier {
  private readonly cache = new Map<string, DomainEvaluation>();

  constructor(private readonly options: DomainVerifierOptions) {}

  async verify(domain: string, usedBy: string[]): Promise<DomainEvaluation> {
    const key = domain.toLowerCase();
    let base = this.cache.get(key);
    if (!base) {
      base = await this.lookup(key);
    }
    const merged = new Set([...base.usedBy, ...usedBy]);
    const evaluation = { ...base, usedBy: [...merged].sort() };
    this.cache.set(key, evaluation);
    return evaluation;
  }

  private async lookup(domain: string): Promise<DomainEvaluation> {
    const { policy, resolver, logger } = this.options;
    const recordName = safeRecordName(domain, policy.domainVerification.recordPrefix);
    const token = policy.domainVerification.challenges.get(domain);

    if (!token) {
      return {
        domain,
        status: 'DOMAIN_CONFIGURATION_INVALID',
        recordName,
        expectedValueDigest: null,
        observedValues: [],
        recordPresent: false,
        source: 'unavailable',
        message: `No challenge is configured for ${domain} in the protected policy. Run \`commit-trust domain setup ${domain}\` and commit the result.`,
        usedBy: [],
      };
    }

    let expected: string;
    try {
      expected = challengeValue(token, policy.domainVerification.valuePrefix);
    } catch (error) {
      return {
        domain,
        status: 'DOMAIN_CONFIGURATION_INVALID',
        recordName,
        expectedValueDigest: null,
        observedValues: [],
        recordPresent: false,
        source: 'unavailable',
        message: `The challenge configured for ${domain} is invalid: ${(error as Error).message}`,
        usedBy: [],
      };
    }

    const expectedValueDigest = await digest(expected);
    logger.debug('Resolving domain challenge', { domain, recordName });

    let records: string[][];
    try {
      records = await resolver.resolveTxt(recordName);
    } catch (error) {
      const kind = classifyDnsError(error);
      const code = (error as NodeJS.ErrnoException | undefined)?.code ?? 'unknown';
      if (kind === 'absent') {
        return {
          domain,
          status: 'DNS_RECORD_MISSING',
          recordName,
          expectedValueDigest,
          observedValues: [],
          recordPresent: false,
          source: 'dns',
          message: `No TXT record found at ${recordName}. Publish the challenge and allow for DNS propagation.`,
          usedBy: [],
        };
      }
      const status: DomainStatus = kind === 'timeout' ? 'VERIFICATION_UNAVAILABLE' : 'DNS_LOOKUP_FAILED';
      return {
        domain,
        status,
        recordName,
        expectedValueDigest,
        observedValues: [],
        recordPresent: false,
        source: 'unavailable',
        message: `DNS lookup for ${recordName} did not complete (${code}). Verification is unavailable, not passed.`,
        usedBy: [],
      };
    }

    const values = records
      .map((chunks) => chunks.join('').trim())
      .filter((value) => value.length > 0);
    const observed = values.slice(0, MAX_REPORTED_RECORDS).map((value) => value.slice(0, MAX_REPORTED_VALUE_LENGTH));

    if (values.length === 0) {
      return {
        domain,
        status: 'DNS_RECORD_MISSING',
        recordName,
        expectedValueDigest,
        observedValues: [],
        recordPresent: false,
        source: 'dns',
        message: `A TXT record set exists at ${recordName} but contains no values.`,
        usedBy: [],
      };
    }

    const matched = values.some((value) => challengeEquals(value, expected));
    return {
      domain,
      status: matched ? 'DOMAIN_VERIFIED' : 'DNS_RECORD_MISMATCH',
      recordName,
      expectedValueDigest,
      observedValues: observed,
      recordPresent: true,
      source: 'dns',
      message: matched
        ? `DNS control of ${domain} is proven by the TXT record at ${recordName}.`
        : `The TXT record at ${recordName} does not contain the expected challenge value.`,
      usedBy: [],
    };
  }
}

function safeRecordName(domain: string, prefix: string): string {
  try {
    return challengeRecordName(domain, prefix);
  } catch {
    return `${prefix}.${domain}`;
  }
}

async function digest(value: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);
}
