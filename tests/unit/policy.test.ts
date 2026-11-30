import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizePolicy } from '../../src/config/policy.js';
import { disableYamlDebugLogging, parsePolicyYaml } from '../../src/config/load.js';
import { rawPolicy } from '../helpers/factories.js';
import { CommitTrustError } from '../../src/errors.js';

function expectConfigError(raw: unknown, pattern: RegExp): void {
  assert.throws(
    () => normalizePolicy(raw),
    (error: unknown) => error instanceof CommitTrustError && error.code === 'CONFIG_INVALID' && pattern.test(error.message),
  );
}

describe('policy validation', () => {
  it('applies secure defaults for an otherwise minimal policy', () => {
    const policy = normalizePolicy({ version: 1 });
    assert.equal(policy.policy.enforcement, 'audit');
    assert.equal(policy.signatures.required, true);
    assert.deepEqual(policy.signatures.acceptedTypes, ['ssh', 'gpg', 'smime']);
    assert.equal(policy.identity.requireVerifiedGithubIdentity, true);
    assert.equal(policy.githubMembership.required, false);
    assert.equal(policy.domainVerification.required, false);
    assert.equal(policy.failurePolicy.verification_unavailable, 'fail');
    assert.equal(policy.pullRequests.verifyAllCommits, true);
  });

  it('rejects unknown and misspelled properties instead of ignoring them', () => {
    expectConfigError(rawPolicy({ signature: { required: false } }), /additional properties/i);
    expectConfigError(rawPolicy({ signatures: { require_github_verifed: false } }), /additional properties/i);
    expectConfigError(rawPolicy({ domain_verification: { allow_subdomain: true } }), /additional properties/i);
  });

  it('rejects a weakened verify_all_commits setting', () => {
    expectConfigError(rawPolicy({ pull_requests: { verify_all_commits: false } }), /must be equal to constant|mock/i);
  });

  it('rejects a policy that cannot fail closed', () => {
    expectConfigError(rawPolicy({ signatures: { require_github_verified: false } }), /must be equal to constant/);
    expectConfigError(rawPolicy({ github_membership: { required: true } }), /organization is required/);
    expectConfigError(rawPolicy({ domain_verification: { required: true } }), /no challenges or required_domains/);
    expectConfigError(rawPolicy({ failure_policy: { verification_unavailable: 'ignore' } }), /cannot be "ignore"/);
    expectConfigError(rawPolicy({ failure_policy: { membership_unavailable: 'ignore' } }), /cannot be "ignore"/);
  });

  it('rejects required membership when no identity role is evaluated', () => {
    expectConfigError(
      rawPolicy({
        github_membership: { required: true, organization: 'acme' },
        identity: { verify_author: false, verify_committer: false, verify_signer: false },
      }),
      /no identity role is evaluated/,
    );
  });

  it('requires a challenge for every required_domain', () => {
    expectConfigError(
      rawPolicy({
        domain_verification: { required: true, required_domains: ['acme.com'] },
        identity: { allowed_domains: ['acme.com'] },
      }),
      /no challenge is configured/,
    );
  });

  it('normalises domains, emails, challenges and exceptions', () => {
    const policy = normalizePolicy(
      rawPolicy({
        identity: { allowed_domains: ['ACME.com.'], allowed_emails: ['Alice@Acme.com'] },
        domain_verification: {
          required: true,
          challenges: { 'ACME.com': 'commit-trust-verification=' + 'a'.repeat(43) },
        },
        exceptions: {
          allowed_bots: ['dependabot[bot]', { login: 'renovate[bot]', reason: 'dependency updates' }],
          allowed_emails: ['Contractor@Elsewhere.example', { email: 'x@y.example', reason: 'vendor' }],
        },
      }),
    );
    assert.deepEqual(policy.identity.allowedDomains, ['acme.com']);
    assert.deepEqual(policy.identity.allowedEmails, ['alice@acme.com']);
    assert.equal(policy.domainVerification.challenges.get('acme.com'), 'a'.repeat(43));
    assert.equal(policy.exceptions.allowedBots.length, 2);
    assert.equal(policy.exceptions.allowedBots[1]?.reason, 'dependency updates');
    assert.deepEqual(policy.exceptions.allowedEmails.map((entry) => entry.email), ['contractor@elsewhere.example', 'x@y.example']);
  });

  it('rejects challenge values that are too short to be CSPRNG output', () => {
    expectConfigError(
      rawPolicy({
        domain_verification: { required: true, challenges: { 'acme.com': 'short' } },
        identity: { allowed_domains: ['acme.com'] },
      }),
      /challengeToken|pattern/i,
    );
  });
});

describe('YAML parsing safety', () => {
  it('rejects duplicate keys', () => {
    assert.throws(
      () => parsePolicyYaml('version: 1\nversion: 1\n', 'test'),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'CONFIG_INVALID',
    );
  });

  it('rejects multiple documents', () => {
    assert.throws(
      () => parsePolicyYaml('version: 1\n---\nversion: 1\n', 'test'),
      (error: unknown) => error instanceof CommitTrustError && /exactly one YAML document/.test(error.message),
    );
  });

  it('rejects non-mapping documents', () => {
    assert.throws(
      () => parsePolicyYaml('- a\n- b\n', 'test'),
      (error: unknown) => error instanceof CommitTrustError && /must be a YAML mapping/.test(error.message),
    );
  });

  it('does not construct functions or arbitrary objects from YAML tags', () => {
    let parsed: unknown;
    try {
      parsed = parsePolicyYaml('version: !!js/function "function(){return 1}"\n', 'test');
    } catch (error) {
      assert.ok(error instanceof CommitTrustError);
      return;
    }
    const value = (parsed as { version?: unknown }).version;
    assert.notEqual(typeof value, 'function');
    assert.equal(typeof value, 'string');
  });

  it('rejects alias expansion bombs', () => {
    const bomb = ['version: 1', 'a: &a ["x","x","x","x","x","x","x","x","x"]', 'b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]', 'c: [*b,*b,*b,*b,*b,*b,*b,*b,*b]'].join('\n');
    assert.throws(
      () => parsePolicyYaml(bomb, 'test'),
      (error: unknown) => error instanceof CommitTrustError,
    );
  });

  it('handles deeply nested collections without overflowing the stack', () => {
    const depth = 3000;
    const text = `version: 1\nnested: ${'['.repeat(depth)}${']'.repeat(depth)}\n`;
    try {
      parsePolicyYaml(text, 'test');
    } catch (error) {
      assert.ok(error instanceof CommitTrustError);
      assert.doesNotMatch(error.message, /Maximum call stack/i);
    }
  });

  it('removes YAML parser debug flags from the environment', () => {
    const env = { LOG_TOKENS: '1', LOG_STREAM: '1', KEEP: 'yes' };
    disableYamlDebugLogging(env);
    assert.deepEqual(env, { KEEP: 'yes' });
  });
});
