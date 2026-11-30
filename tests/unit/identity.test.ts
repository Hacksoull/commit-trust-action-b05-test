import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { botExceptionFor, evaluateIdentity, isBotActor } from '../../src/identity/evaluate.js';
import { makePolicy } from '../helpers/factories.js';
import type { CommitIdentity, GitHubActor } from '../../src/types.js';

const alice: CommitIdentity = {
  name: 'Alice',
  email: 'alice@acme.com',
  date: null,
  actor: { login: 'alice', id: 1, type: 'User' },
};

const linkedActor: GitHubActor = { login: 'alice', id: 1, type: 'User' };

describe('identity approval', () => {
  it('approves an allowed corporate domain and records the basis', () => {
    const result = evaluateIdentity({ role: 'author', identity: alice, actor: linkedActor, policy: makePolicy(), subject: 'a'.repeat(40) });
    assert.equal(result.approved, true);
    assert.equal(result.matchedBy, 'allowed_domain');
    assert.equal(result.githubAccountLinked, true);
    assert.equal(result.checks.some((check) => check.status === 'failed'), false);
  });

  it('rejects a lookalike domain even with subdomain matching enabled', () => {
    const policy = makePolicy({
      identity: { allowed_domains: ['acme.com'] },
      domain_verification: { allow_subdomains: true },
    });
    const result = evaluateIdentity({
      role: 'author',
      identity: { ...alice, email: 'alice@acme.com.attacker.example' },
      actor: linkedActor,
      policy,
      subject: 'b'.repeat(40),
    });
    assert.equal(result.approved, false);
    assert.ok(result.checks.some((check) => check.status === 'failed' && check.code === 'IDENTITY_NOT_APPROVED'));
  });

  it('accepts an allowed subdomain only when explicitly enabled', () => {
    const disabled = evaluateIdentity({
      role: 'author',
      identity: { ...alice, email: 'alice@mail.acme.com' },
      actor: linkedActor,
      policy: makePolicy(),
      subject: 'c'.repeat(40),
    });
    assert.equal(disabled.approved, false);
    const enabled = evaluateIdentity({
      role: 'author',
      identity: { ...alice, email: 'alice@mail.acme.com' },
      actor: linkedActor,
      policy: makePolicy({ domain_verification: { allow_subdomains: true } }),
      subject: 'c'.repeat(40),
    });
    assert.equal(enabled.approved, true);
  });

  it('accepts an explicit email exception with an audit reason', () => {
    const policy = makePolicy({
      exceptions: { allowed_emails: [{ email: 'contractor@elsewhere.example', reason: 'SOW-123, expires 2026-12-31' }] },
    });
    const result = evaluateIdentity({
      role: 'author',
      identity: { ...alice, email: 'contractor@elsewhere.example' },
      actor: linkedActor,
      policy,
      subject: 'd'.repeat(40),
    });
    assert.equal(result.approved, true);
    assert.equal(result.matchedBy, 'exception_email');
    assert.match(result.checks.find((check) => check.code === 'IDENTITY_EMAIL_EXCEPTION')?.message ?? '', /SOW-123/);
  });

  it('accepts an allowed GitHub user independently of email', () => {
    const policy = makePolicy({ identity: { allowed_github_users: ['Alice'] } });
    const result = evaluateIdentity({
      role: 'author',
      identity: { ...alice, email: 'alice@personal.example' },
      actor: linkedActor,
      policy,
      subject: 'e'.repeat(40),
    });
    assert.equal(result.approved, true);
    assert.equal(result.matchedBy, 'allowed_github_user');
  });

  it('fails an unlinked identity when GitHub identity verification is required', () => {
    const result = evaluateIdentity({
      role: 'committer',
      identity: { ...alice, email: 'alice@acme.com', actor: { login: null, id: null, type: null } },
      actor: null,
      policy: makePolicy(),
      subject: 'f'.repeat(40),
    });
    assert.equal(result.githubAccountLinked, false);
    assert.ok(result.checks.some((check) => check.status === 'failed' && check.code === 'GITHUB_IDENTITY_UNLINKED'));
  });

  it('rejects malformed email metadata', () => {
    const result = evaluateIdentity({
      role: 'author',
      identity: { ...alice, email: 'Alice <alice@acme.com>' },
      actor: linkedActor,
      policy: makePolicy(),
      subject: '1'.repeat(40),
    });
    assert.equal(result.emailValid, false);
    assert.ok(result.checks.some((check) => check.status === 'failed' && check.code === 'IDENTITY_EMAIL_INVALID'));
  });

  it('treats a missing email as a failure, not an empty success', () => {
    const result = evaluateIdentity({
      role: 'author',
      identity: { name: 'x', email: null, date: null, actor: { login: null, id: null, type: null } },
      actor: null,
      policy: makePolicy({ identity: { require_verified_github_identity: false } }),
      subject: '2'.repeat(40),
    });
    assert.equal(result.approved, false);
    assert.ok(result.checks.some((check) => check.code === 'IDENTITY_EMAIL_MISSING' && check.status === 'failed'));
  });

  it('does not assert approval when no allowlist exists', () => {
    const policy = makePolicy({ identity: { allowed_domains: [], allowed_emails: [], allowed_github_users: [] } });
    const result = evaluateIdentity({ role: 'author', identity: alice, actor: linkedActor, policy, subject: '3'.repeat(40) });
    assert.equal(result.approved, null);
    assert.ok(result.checks.some((check) => check.code === 'IDENTITY_ALLOWLIST_NOT_CONFIGURED'));
  });
});

describe('bot exceptions', () => {
  const policy = makePolicy({ exceptions: { allowed_bots: ['dependabot[bot]'] } });

  it('applies only to GitHub Bot accounts that are explicitly listed', () => {
    assert.equal(isBotActor({ login: 'dependabot[bot]', id: 2, type: 'Bot' }), true);
    assert.equal(isBotActor({ login: 'dependabot', id: 2, type: 'User' }), false);
    assert.equal(botExceptionFor({ login: 'dependabot[bot]', id: 2, type: 'Bot' }, policy)?.login, 'dependabot[bot]');
    assert.equal(botExceptionFor({ login: 'renovate[bot]', id: 3, type: 'Bot' }, policy), null);
    assert.equal(botExceptionFor({ login: 'dependabot', id: 4, type: 'User' }, policy), null);
  });

  it('passes identity for an allowed bot without an allowlisted email', () => {
    const result = evaluateIdentity({
      role: 'author',
      identity: { name: 'dependabot', email: '49699333+dependabot[bot]@users.noreply.github.com', date: null, actor: { login: 'dependabot[bot]', id: 2, type: 'Bot' } },
      actor: { login: 'dependabot[bot]', id: 2, type: 'Bot' },
      policy,
      subject: '4'.repeat(40),
    });
    assert.equal(result.approved, true);
    assert.equal(result.matchedBy, 'allowed_bot');
  });

  it('cannot be spoofed by naming a user account "dependabot[bot]"', () => {
    const result = evaluateIdentity({
      role: 'author',
      identity: { name: 'x', email: 'x@evil.example', date: null, actor: { login: 'dependabot[bot]', id: 5, type: 'User' } },
      actor: { login: 'dependabot[bot]', id: 5, type: 'User' },
      policy,
      subject: '5'.repeat(40),
    });
    assert.equal(result.approved, false);
  });
});
