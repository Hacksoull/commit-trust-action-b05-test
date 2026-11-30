import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GitHubClient } from '../../src/github/client.js';
import { discoverCommits, fetchCommitDetail } from '../../src/github/commits.js';
import { Redactor } from '../../src/redact.js';
import { Logger } from '../../src/logger.js';
import { createFetchMock } from '../helpers/factories.js';
import { CommitTrustError } from '../../src/errors.js';
import type { JsonValue } from '../../src/lib/json.js';

const logger = new Logger(new Redactor(), false);
const BASE = 'https://api.github.test';

function github(fetchImpl: typeof fetch): GitHubClient {
  return new GitHubClient({
    token: 'token-value-123',
    apiBaseUrl: BASE,
    timeoutMs: 1000,
    maxRequests: 100,
    retries: 0,
    logger,
    fetchImpl,
  });
}

function prPayload(number = 7): JsonValue {
  return { pull_request: { number, base: { sha: 'b'.repeat(40) }, head: { sha: 'c'.repeat(40) } } };
}

function options(fetchImpl: typeof fetch, payload: JsonValue, eventName = 'pull_request', maxCommits = 100) {
  return {
    eventName,
    payload,
    owner: 'acme',
    repo: 'widgets',
    client: github(fetchImpl),
    maxCommits,
    logger,
  };
}

const shaA = '1'.repeat(40);
const shaB = '2'.repeat(40);
const shaC = '3'.repeat(40);

describe('pull request commit discovery', () => {
  it('paginates the full commit list and deduplicates', async () => {
    const { fetchImpl, calls } = createFetchMock([
      {
        url: (url) => url.includes('/pulls/7/commits') && /[?&]page=1(?:&|$)/.test(url),
        body: [{ sha: shaA }, { sha: shaB }, { sha: shaA }],
        headers: { link: `<${BASE}/repos/acme/widgets/pulls/7/commits?per_page=100&page=2>; rel="next"` },
      },
      {
        url: (url) => url.includes('/pulls/7/commits') && /[?&]page=2(?:&|$)/.test(url),
        body: [{ sha: shaC }],
      },
    ]);
    const result = await discoverCommits(options(fetchImpl, prPayload()));
    assert.deepEqual(result.shas, [shaA, shaB, shaC]);
    assert.equal(result.source, 'pull_request_commits_api');
    assert.equal(result.baseSha, 'b'.repeat(40));
    assert.equal(result.pullRequestNumber, 7);
    assert.equal(calls.length, 2);
  });

  it('refuses to evaluate a partial set when max_commits is exceeded', async () => {
    const { fetchImpl } = createFetchMock([{ url: (url) => url.includes('/pulls/7/commits'), body: [{ sha: shaA }, { sha: shaB }] }]);
    await assert.rejects(
      () => discoverCommits(options(fetchImpl, prPayload(), 'pull_request', 1)),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'COMMIT_LIMIT_EXCEEDED',
    );
  });

  it('refuses a pull request that reports no commits', async () => {
    const { fetchImpl } = createFetchMock([{ url: (url) => url.includes('/pulls/7/commits'), body: [] }]);
    await assert.rejects(
      () => discoverCommits(options(fetchImpl, prPayload())),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'COMMIT_DISCOVERY_FAILED',
    );
  });

  it('refuses pull_request_target outright', async () => {
    const { fetchImpl } = createFetchMock([]);
    await assert.rejects(
      () => discoverCommits(options(fetchImpl, prPayload(), 'pull_request_target')),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'UNSUPPORTED_EVENT' && /privileged/.test(error.message),
    );
  });
});

describe('explicit commit SHAs', () => {
  it('accepts full 40- and 64-character SHAs and deduplicates', async () => {
    const sha256 = 'd'.repeat(64);
    const { fetchImpl } = createFetchMock([]);
    const result = await discoverCommits({
      ...options(fetchImpl, null, 'workflow_dispatch'),
      commitShasInput: `${shaA}, ${sha256}, ${shaA}`,
    });
    assert.deepEqual(result.shas, [shaA, sha256]);
    assert.equal(result.source, 'commit_shas_input');
  });

  it('rejects abbreviated or malformed SHAs', async () => {
    const { fetchImpl } = createFetchMock([]);
    for (const value of ['abc1234', '1'.repeat(39), 'g'.repeat(40), '1'.repeat(41)]) {
      await assert.rejects(
        () => discoverCommits({ ...options(fetchImpl, null, 'workflow_dispatch'), commitShasInput: value }),
        (error: unknown) => error instanceof CommitTrustError && error.code === 'INPUT_INVALID',
        value,
      );
    }
  });

  it('rejects explicit SHAs on event-derived commit sets', async () => {
    for (const eventName of ['pull_request', 'pull_request_target', 'push', 'merge_group', 'workflow_run']) {
      const { fetchImpl } = createFetchMock([]);
      await assert.rejects(
        () => discoverCommits({ ...options(fetchImpl, prPayload(), eventName), commitShasInput: shaA }),
        (error: unknown) => error instanceof CommitTrustError && error.code !== 'INTERNAL_ERROR',
        eventName,
      );
    }
  });
});

describe('push commit discovery', () => {
  it('uses the compare API and fails if GitHub returns fewer commits than it reported', async () => {
    const { fetchImpl } = createFetchMock([
      {
        url: (url) => url.includes('/compare/') && url.includes('page=1'),
        body: { total_commits: 2, commits: [{ sha: shaA }, { sha: shaB }] },
      },
    ]);
    const payload: JsonValue = { before: 'a'.repeat(40), after: shaC, commits: [] };
    const result = await discoverCommits(options(fetchImpl, payload, 'push'));
    assert.deepEqual(result.shas, [shaA, shaB]);
    assert.equal(result.source, 'compare_api');

    const truncated = createFetchMock([{ url: (url) => url.includes('/compare/'), body: { total_commits: 5, commits: [{ sha: shaA }] } }]);
    await assert.rejects(
      () => discoverCommits(options(truncated.fetchImpl, payload, 'push')),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'COMMIT_DISCOVERY_FAILED',
    );
  });

  it('refuses a truncated new-branch push instead of guessing', async () => {
    const { fetchImpl } = createFetchMock([]);
    const payload: JsonValue = {
      before: '0'.repeat(40),
      after: shaC,
      commits: Array.from({ length: 20 }, (_value, index) => ({ id: index.toString(16).padStart(40, '0') })),
    };
    await assert.rejects(
      () => discoverCommits(options(fetchImpl, payload, 'push')),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'COMMIT_DISCOVERY_FAILED',
    );
  });
});

describe('workflow_run discovery', () => {
  it('resolves the pull request from the head commit when the payload omits it', async () => {
    const { fetchImpl } = createFetchMock([
      { url: (url) => url.endsWith(`/commits/${shaC}/pulls`), body: [{ number: 12, base: { sha: 'b'.repeat(40) } }] },
      { url: (url) => url.includes('/pulls/12/commits'), body: [{ sha: shaA }] },
    ]);
    const payload: JsonValue = { workflow_run: { head_sha: shaC, pull_requests: [] } };
    const result = await discoverCommits(options(fetchImpl, payload, 'workflow_run'));
    assert.equal(result.pullRequestNumber, 12);
    assert.deepEqual(result.shas, [shaA]);
  });
});

describe('commit detail', () => {
  it('rejects a response whose SHA does not match the request', async () => {
    const { fetchImpl } = createFetchMock([{ url: (url) => url.includes('/commits/'), body: { sha: shaB } }]);
    await assert.rejects(
      () => fetchCommitDetail(github(fetchImpl), 'acme', 'widgets', shaA),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'COMMIT_DISCOVERY_FAILED',
    );
  });
});
