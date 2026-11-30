import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GitHubClient } from '../../src/github/client.js';
import { MembershipChecker } from '../../src/github/membership.js';
import { Redactor } from '../../src/redact.js';
import { Logger } from '../../src/logger.js';
import { createFetchMock } from '../helpers/factories.js';
import { makePolicy } from '../helpers/factories.js';

function github(fetchImpl: typeof fetch): GitHubClient {
  return new GitHubClient({
    token: 'token-value-123',
    apiBaseUrl: 'https://api.github.test',
    timeoutMs: 1000,
    maxRequests: 50,
    retries: 0,
    logger: new Logger(new Redactor(), false),
    fetchImpl,
  });
}

const policy = makePolicy({ github_membership: { required: true, organization: 'acme', teams: [] } });

describe('organisation membership', () => {
  it('verifies an active member', async () => {
    const { fetchImpl } = createFetchMock([
      { url: (url) => url.endsWith('/orgs/acme/memberships/alice'), body: { state: 'active', role: 'member' } },
    ]);
    const result = await new MembershipChecker({ client: github(fetchImpl), policy, logger: new Logger(new Redactor(), false) }).check('alice');
    assert.equal(result.status, 'MEMBERSHIP_VERIFIED');
    assert.equal(result.state, 'active');
  });

  it('does not treat a pending invitation as membership', async () => {
    const { fetchImpl } = createFetchMock([
      { url: (url) => url.endsWith('/orgs/acme/memberships/carol'), body: { state: 'pending', role: 'direct_member' } },
    ]);
    const result = await new MembershipChecker({ client: github(fetchImpl), policy, logger: new Logger(new Redactor(), false) }).check('carol');
    assert.equal(result.status, 'MEMBERSHIP_PENDING');
    assert.notEqual(result.status, 'MEMBERSHIP_VERIFIED');
  });

  it('reports a 404 as not a member', async () => {
    const { fetchImpl } = createFetchMock([
      { url: (url) => url.endsWith('/orgs/acme/memberships/bob'), status: 404, body: { message: 'Not Found' } },
    ]);
    const result = await new MembershipChecker({ client: github(fetchImpl), policy, logger: new Logger(new Redactor(), false) }).check('bob');
    assert.equal(result.status, 'NOT_A_MEMBER');
  });

  it('requires every configured team to be active', async () => {
    const teamPolicy = makePolicy({ github_membership: { required: true, organization: 'acme', teams: ['security'] } });
    const { fetchImpl } = createFetchMock([
      { url: (url) => url.endsWith('/orgs/acme/memberships/alice'), body: { state: 'active', role: 'member' } },
      { url: (url) => url.includes('/orgs/acme/teams/security/memberships/alice'), body: { state: 'pending', role: 'member' } },
    ]);
    const result = await new MembershipChecker({ client: github(fetchImpl), policy: teamPolicy, logger: new Logger(new Redactor(), false) }).check('alice');
    assert.equal(result.status, 'TEAM_MEMBERSHIP_PENDING');
    assert.equal(result.teams[0]?.state, 'pending');
  });

  it('reports missing credentials and permission failures as unavailable, never success', async () => {
    const noClient = await new MembershipChecker({
      client: null,
      policy,
      logger: new Logger(new Redactor(), false),
      unavailableReason: 'GitHub App credentials are missing',
    }).check('alice');
    assert.equal(noClient.status, 'MEMBERSHIP_UNAVAILABLE');
    assert.match(noClient.message, /missing/);

    const { fetchImpl } = createFetchMock([{ url: (url) => url.includes('/memberships/dave'), status: 403, body: { message: 'Forbidden' } }]);
    const denied = await new MembershipChecker({ client: github(fetchImpl), policy, logger: new Logger(new Redactor(), false) }).check('dave');
    assert.equal(denied.status, 'MEMBERSHIP_UNAVAILABLE');
    assert.match(denied.message, /read:org/);
  });

  it('caches lookups per run', async () => {
    const { fetchImpl, calls } = createFetchMock([
      { url: (url) => url.endsWith('/orgs/acme/memberships/alice'), body: { state: 'active', role: 'member' } },
    ]);
    const checker = new MembershipChecker({ client: github(fetchImpl), policy, logger: new Logger(new Redactor(), false) });
    await checker.check('alice');
    await checker.check('Alice');
    assert.equal(calls.length, 1);
  });

  it('fails safely when the organisation is not configured', async () => {
    const broken = makePolicy({ github_membership: { required: false } });
    const { fetchImpl } = createFetchMock([]);
    const result = await new MembershipChecker({ client: github(fetchImpl), policy: broken, logger: new Logger(new Redactor(), false) }).check('alice');
    assert.equal(result.status, 'MEMBERSHIP_CONFIGURATION_INVALID');
  });
});
