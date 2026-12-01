import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainVerifier } from '../../src/domain/verify.js';
import { generateChallengeToken } from '../../src/domain/challenge.js';
import { Logger } from '../../src/logger.js';
import { Redactor } from '../../src/redact.js';
import { makeDomainPolicy, memoryResolver } from '../helpers/factories.js';

const token = generateChallengeToken();
const policy = makeDomainPolicy({ 'acme.com': token });
const logger = new Logger(new Redactor(), false);

function verifier(resolver: ReturnType<typeof memoryResolver>) {
  return new DomainVerifier({ resolver, policy, logger });
}

describe('DNS TXT domain verification', () => {
  it('verifies a matching record and reports the digest, not the challenge', async () => {
    const resolver = memoryResolver({ '_commit-trust.acme.com': [`commit-trust-verification=${token}`] });
    const result = await verifier(resolver).verify('acme.com', ['author:alice@acme.com']);
    assert.equal(result.status, 'DOMAIN_VERIFIED');
    assert.equal(result.recordPresent, true);
    assert.match(result.expectedValueDigest ?? '', /^[0-9a-f]{16}$/);
    assert.deepEqual(result.usedBy, ['author:alice@acme.com']);
    assert.equal(resolver.calls[0], '_commit-trust.acme.com');
  });

  it('accepts the expected value among several TXT records', async () => {
    const resolver = memoryResolver({
      '_commit-trust.acme.com': ['v=spf1 -all', `commit-trust-verification=${token}`],
    });
    assert.equal((await verifier(resolver).verify('acme.com', [])).status, 'DOMAIN_VERIFIED');
  });

  it('classifies missing, mismatched and failed lookups separately', async () => {
    const missing = await verifier(memoryResolver({})).verify('acme.com', []);
    assert.equal(missing.status, 'DNS_RECORD_MISSING');

    const mismatch = await verifier(memoryResolver({ '_commit-trust.acme.com': ['commit-trust-verification=' + 'b'.repeat(43)] })).verify('acme.com', []);
    assert.equal(mismatch.status, 'DNS_RECORD_MISMATCH');
    assert.equal(mismatch.recordPresent, true);

    const timeoutError = Object.assign(new Error('query timed out'), { code: 'ETIMEOUT' });
    const timeout = await verifier(memoryResolver({ '_commit-trust.acme.com': timeoutError })).verify('acme.com', []);
    assert.equal(timeout.status, 'VERIFICATION_UNAVAILABLE');
    assert.equal(timeout.source, 'unavailable');

    const servfailError = Object.assign(new Error('server failure'), { code: 'ESERVFAIL' });
    const servfail = await verifier(memoryResolver({ '_commit-trust.acme.com': servfailError })).verify('acme.com', []);
    assert.equal(servfail.status, 'DNS_LOOKUP_FAILED');
  });

  it('classifies injected resolver failures without false success', async () => {
    const cases: Array<[string, string]> = [
      ['ETIMEOUT', 'VERIFICATION_UNAVAILABLE'],
      ['EAI_AGAIN', 'VERIFICATION_UNAVAILABLE'],
      ['ESERVFAIL', 'DNS_LOOKUP_FAILED'],
      ['EBADRESP', 'DNS_LOOKUP_FAILED'],
      ['ENODATA', 'DNS_RECORD_MISSING'],
      ['ENOTFOUND', 'DNS_RECORD_MISSING'],
      ['ENOTEMPTY', 'DNS_RECORD_MISSING'],
    ];
    for (const [code, expected] of cases) {
      const error = Object.assign(new Error(`${code} injected failure`), { code });
      const result = await verifier(memoryResolver({ '_commit-trust.acme.com': error })).verify('acme.com', []);
      assert.equal(result.status, expected, code);
      assert.equal(result.recordPresent, false, code);
      assert.notEqual(result.status, 'DOMAIN_VERIFIED', code);
    }
  });

  it('fails configuration when no challenge is configured', async () => {
    const noChallenge = makeDomainPolicy({ 'example.org': token }, { identity: { allowed_domains: ['acme.com'] } });
    // Bypass the "required domain has a challenge" invariant by removing the challenge after normalisation.
    noChallenge.domainVerification.challenges.clear();
    noChallenge.domainVerification.requiredDomains = [];
    const result = await new DomainVerifier({ resolver: memoryResolver({}), policy: noChallenge, logger }).verify('acme.com', []);
    assert.equal(result.status, 'DOMAIN_CONFIGURATION_INVALID');
  });

  it('performs one DNS lookup per domain per run', async () => {
    const resolver = memoryResolver({ '_commit-trust.acme.com': [`commit-trust-verification=${token}`] });
    const instance = verifier(resolver);
    await instance.verify('acme.com', ['author:a']);
    const second = await instance.verify('ACME.com', ['committer:b']);
    assert.equal(resolver.calls.length, 1);
    assert.deepEqual(second.usedBy, ['author:a', 'committer:b']);
  });

  it('records when the challenge does not apply to the verified domain', async () => {
    const subPolicy = makeDomainPolicy({ 'acme.com': token }, { domain_verification: { allow_subdomains: true } });
    const result = await new DomainVerifier({ resolver: memoryResolver({}), policy: subPolicy, logger }).verify('mail.acme.com', []);
    assert.equal(result.status, 'DOMAIN_CONFIGURATION_INVALID');
    assert.match(result.message, /No challenge is configured/);
  });
});
