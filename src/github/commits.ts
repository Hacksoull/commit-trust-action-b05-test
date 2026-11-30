import { CommitTrustError, errorMessage } from '../errors.js';
import type { Logger } from '../logger.js';
import { asArray, asObject, asString, getPath, isFullSha, isZeroSha, type JsonValue } from '../lib/json.js';
import { GitHubClient } from './client.js';

export interface CommitDiscoveryResult {
  shas: string[];
  source: 'pull_request_commits_api' | 'compare_api' | 'event_payload' | 'commit_shas_input' | 'head_only';
  baseSha: string | null;
  headSha: string | null;
  pullRequestNumber: number | null;
  notes: string[];
  excluded: Array<{ sha: string; reason: string }>;
}

export interface CommitDiscoveryOptions {
  eventName: string;
  payload: JsonValue;
  owner: string;
  repo: string;
  client: GitHubClient;
  maxCommits: number;
  logger: Logger;
  commitShasInput?: string;
  dispatchBase?: string | null;
  dispatchHead?: string | null;
}

const PER_PAGE = 100;

function dedupe(shas: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const sha of shas) {
    const normalized = sha.toLowerCase();
    if (!isFullSha(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    output.push(normalized);
  }
  return output;
}

function parseShaList(input: string | undefined): string[] {
  if (!input) return [];
  const parts = input
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const invalid = parts.filter((part) => !isFullSha(part));
  if (invalid.length > 0) {
    throw new CommitTrustError('INPUT_INVALID', `commit-shas contains values that are not full 40- or 64-character hex SHAs: ${invalid.join(', ')}`);
  }
  return parts;
}

function getPullRequestNumber(payload: JsonValue): number | null {
  const direct = getPath(payload, 'pull_request', 'number');
  if (typeof direct === 'number') return direct;
  const workflowRun = getPath(payload, 'workflow_run', 'pull_requests');
  const array = asArray(workflowRun);
  if (array && array.length > 0) {
    const number = asObject(array[0])?.number;
    if (typeof number === 'number') return number;
  }
  return null;
}

async function listPullRequestCommits(options: CommitDiscoveryOptions, prNumber: number): Promise<string[]> {
  const { client, owner, repo, maxCommits } = options;
  const shas: string[] = [];
  let page = 1;
  let next: string | null =
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${prNumber}/commits?per_page=${PER_PAGE}&page=1`;

  while (next) {
    const response = await client.get<JsonValue[]>(next, { accept: 'application/vnd.github+json' });
    const commits = asArray(response.data) ?? [];
    for (const commit of commits) {
      const sha = asString(asObject(commit)?.sha);
      if (sha && isFullSha(sha)) shas.push(sha);
    }
    if (shas.length > maxCommits) {
      throw new CommitTrustError(
        'COMMIT_LIMIT_EXCEEDED',
        `Pull request ${prNumber} has more than ${maxCommits} commits. Commit Trust refuses to evaluate a partial commit set; raise limits.max_commits or split the pull request.`,
        { details: { maxCommits } },
      );
    }
    next = GitHubClient.parseNextLink(response.headers.get('link'));
    page += 1;
    if (page > 1000) throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', 'Pull request commit pagination did not terminate');
  }

  if (commitsLength(shas) === 0) {
    throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', `Pull request ${prNumber} reported no commits; refusing to report a vacuous success.`);
  }
  return shas;
}

function commitsLength(shas: string[]): number {
  return shas.length;
}

interface CompareResponse {
  total_commits?: number;
  commits?: JsonValue[];
}

async function listCompareCommits(options: CommitDiscoveryOptions, before: string, after: string): Promise<string[]> {
  const { client, owner, repo, maxCommits } = options;
  const shas: string[] = [];
  let page = 1;
  let total: number | null = null;
  let next: string | null =
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/compare/${encodeURIComponent(before)}...${encodeURIComponent(after)}?per_page=${PER_PAGE}&page=1`;

  while (next) {
    const response = await client.get<CompareResponse>(next, { accept: 'application/vnd.github+json' });
    total = typeof response.data?.total_commits === 'number' ? response.data.total_commits : total;
    if (total !== null && total > maxCommits) {
      throw new CommitTrustError(
        'COMMIT_LIMIT_EXCEEDED',
        `The commit range contains ${total} commits, which exceeds max_commits=${maxCommits}. Refusing to evaluate a partial set.`,
        { details: { total, maxCommits } },
      );
    }
    for (const commit of asArray(response.data?.commits) ?? []) {
      const sha = asString(asObject(commit)?.sha);
      if (sha && isFullSha(sha)) shas.push(sha);
    }
    next = GitHubClient.parseNextLink(response.headers.get('link'));
    page += 1;
    if (page > 1000) throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', 'Compare pagination did not terminate');
  }

  if (total !== null && shas.length < total) {
    throw new CommitTrustError(
      'COMMIT_DISCOVERY_FAILED',
      `GitHub reported ${total} commits in the range but only ${shas.length} were returned. Refusing to evaluate an incomplete set.`,
    );
  }
  return shas;
}

/**
 * Resolve the exact commit set for this run. Every path either returns a
 * complete list or throws; a partial list is never silently accepted.
 */
export async function discoverCommits(options: CommitDiscoveryOptions): Promise<CommitDiscoveryResult> {
  const { eventName, payload, client, owner, repo, logger } = options;
  const notes: string[] = [];

  if (eventName === 'pull_request_target') {
    throw new CommitTrustError(
      'UNSUPPORTED_EVENT',
      'pull_request_target is intentionally unsupported: it runs in a privileged context with a repository-write token. Use pull_request for the untrusted stage and workflow_run for the privileged gate.',
    );
  }

  const explicit = parseShaList(options.commitShasInput);
  if (explicit.length > 0) {
    const manualEvents = new Set(['workflow_dispatch', 'schedule', 'repository_dispatch']);
    if (!manualEvents.has(eventName)) {
      throw new CommitTrustError(
        'INPUT_INVALID',
        `commit-shas is not supported for ${eventName} events because it can omit commits from the event-derived set. Use it only with workflow_dispatch, schedule or repository_dispatch.`,
      );
    }
    if (explicit.length > options.maxCommits) {
      throw new CommitTrustError('COMMIT_LIMIT_EXCEEDED', `commit-shas contains ${explicit.length} commits, exceeding max_commits=${options.maxCommits}`);
    }
    return {
      shas: dedupe(explicit),
      source: 'commit_shas_input',
      baseSha: options.dispatchBase ?? null,
      headSha: options.dispatchHead ?? null,
      pullRequestNumber: getPullRequestNumber(payload),
      notes,
      excluded: [],
    };
  }

  if (eventName === 'pull_request') {
    const prNumber = getPullRequestNumber(payload);
    if (!prNumber) throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', 'pull_request event is missing pull_request.number');
    const baseSha = asString(getPath(payload, 'pull_request', 'base', 'sha'));
    const headSha = asString(getPath(payload, 'pull_request', 'head', 'sha'));
    const shas = await listPullRequestCommits(options, prNumber);
    logger.debug('Discovered pull request commits', { prNumber, count: shas.length });
    return {
      shas: dedupe(shas),
      source: 'pull_request_commits_api',
      baseSha,
      headSha,
      pullRequestNumber: prNumber,
      notes: ['Commit set came from the pull request commits API, not from the checked-out git history.'],
      excluded: [],
    };
  }

  if (eventName === 'workflow_run') {
    const headSha = asString(getPath(payload, 'workflow_run', 'head_sha'));
    let prNumber = getPullRequestNumber(payload);
    let baseSha: string | null = null;
    if (!prNumber && headSha) {
      const response = await client.get<JsonValue[]>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(headSha)}/pulls`,
        { accept: 'application/vnd.github+json' },
      );
      const pulls = asArray(response.data) ?? [];
      const first = asObject(pulls[0]);
      const number = first?.number;
      if (typeof number === 'number') {
        prNumber = number;
        baseSha = asString(asObject(first?.base)?.sha);
        notes.push('Pull request resolved from the head commit because workflow_run did not include it.');
      }
    }
    if (prNumber) {
      if (!baseSha) {
        const pr = await client.get<JsonValue>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${prNumber}`);
        baseSha = asString(getPath(pr.data, 'base', 'sha'));
      }
      const shas = await listPullRequestCommits(options, prNumber);
      return {
        shas: dedupe(shas),
        source: 'pull_request_commits_api',
        baseSha,
        headSha,
        pullRequestNumber: prNumber,
        notes,
        excluded: [],
      };
    }
    if (!headSha) {
      throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', 'workflow_run event has no pull request and no head_sha; pass commit-shas explicitly.');
    }
    notes.push('No pull request was found; evaluating the workflow_run head commit only.');
    return {
      shas: [headSha.toLowerCase()],
      source: 'head_only',
      baseSha: null,
      headSha,
      pullRequestNumber: null,
      notes,
      excluded: [],
    };
  }

  if (eventName === 'push') {
    const before = asString(getPath(payload, 'before'));
    const after = asString(getPath(payload, 'after'));
    if (!after || !isFullSha(after)) {
      throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', 'push event is missing a valid after SHA');
    }
    if (before && isFullSha(before) && !isZeroSha(before)) {
      const shas = await listCompareCommits(options, before, after);
      return { shas: dedupe(shas), source: 'compare_api', baseSha: before, headSha: after, pullRequestNumber: null, notes, excluded: [] };
    }

    const payloadCommits = asArray(getPath(payload, 'commits')) ?? [];
    const eventShas = payloadCommits
      .map((commit) => asString(asObject(commit)?.id))
      .filter((sha): sha is string => Boolean(sha && isFullSha(sha)));
    if (eventShas.length >= 20) {
      throw new CommitTrustError(
        'COMMIT_DISCOVERY_FAILED',
        'This push created a branch and GitHub truncated the commit list at 20. Pass the full commit range explicitly via commit-shas, or push through a pull request.',
      );
    }
    if (eventShas.length > 0) {
      notes.push('New branch push: commit set came from the event payload.');
      return { shas: dedupe(eventShas), source: 'event_payload', baseSha: null, headSha: after, pullRequestNumber: null, notes, excluded: [] };
    }
    notes.push('Push event contained no commit list; evaluating the pushed head commit only.');
    return { shas: [after.toLowerCase()], source: 'head_only', baseSha: null, headSha: after, pullRequestNumber: null, notes, excluded: [] };
  }

  if (eventName === 'merge_group') {
    const baseSha = asString(getPath(payload, 'merge_group', 'base_sha'));
    const headSha = asString(getPath(payload, 'merge_group', 'head_sha'));
    if (!baseSha || !headSha || !isFullSha(baseSha) || !isFullSha(headSha)) {
      throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', 'merge_group event is missing base_sha or head_sha');
    }
    const shas = await listCompareCommits(options, baseSha, headSha);
    return { shas: dedupe(shas), source: 'compare_api', baseSha, headSha, pullRequestNumber: null, notes, excluded: [] };
  }

  if (eventName === 'workflow_dispatch' || eventName === 'schedule' || eventName === 'repository_dispatch') {
    const base = options.dispatchBase ?? null;
    const head = options.dispatchHead ?? null;
    if (base && head && isFullSha(base) && isFullSha(head)) {
      const shas = await listCompareCommits(options, base, head);
      return { shas: dedupe(shas), source: 'compare_api', baseSha: base, headSha: head, pullRequestNumber: null, notes, excluded: [] };
    }
    if (head && isFullSha(head)) {
      return { shas: [head.toLowerCase()], source: 'head_only', baseSha: null, headSha: head, pullRequestNumber: null, notes, excluded: [] };
    }
    throw new CommitTrustError(
      'COMMIT_DISCOVERY_FAILED',
      `${eventName} requires commit-shas or base/head dispatch inputs; refusing to guess which commits to verify.`,
    );
  }

  throw new CommitTrustError(
    'UNSUPPORTED_EVENT',
    `Event ${eventName} is not supported for automatic commit discovery. Pass commit-shas explicitly, or use pull_request, push, merge_group or workflow_dispatch.`,
  );
}

export interface GithubCommitDetail {
  sha: string;
  node_id?: string;
  html_url?: string;
  commit: {
    message: string;
    author: { name: string | null; email: string | null; date: string | null } | null;
    committer: { name: string | null; email: string | null; date: string | null } | null;
    verification?: {
      verified: boolean;
      reason: string;
      signature: string | null;
      payload: string | null;
      verified_at: string | null;
    } | null;
  };
  author: { login?: string; id?: number; type?: string; html_url?: string } | null;
  committer: { login?: string; id?: number; type?: string; html_url?: string } | null;
  parents: Array<{ sha: string }>;
}

export async function fetchCommitDetail(client: GitHubClient, owner: string, repo: string, sha: string): Promise<GithubCommitDetail> {
  const response = await client.get<GithubCommitDetail>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`,
    { accept: 'application/vnd.github+json' },
  );
  if (!response.data || typeof response.data !== 'object' || response.data.sha !== sha) {
    throw new CommitTrustError('COMMIT_DISCOVERY_FAILED', `GitHub returned commit data that does not match the requested SHA ${sha}`);
  }
  return response.data;
}

export async function fetchCommitDetails(
  client: GitHubClient,
  owner: string,
  repo: string,
  shas: string[],
  concurrency: number,
): Promise<{ details: Map<string, GithubCommitDetail>; errors: Map<string, string> }> {
  const details = new Map<string, GithubCommitDetail>();
  const errors = new Map<string, string>();
  const queue = [...shas];
  const workers = Array.from({ length: Math.min(Math.max(concurrency, 1), 8) }, async () => {
    for (;;) {
      const sha = queue.shift();
      if (!sha) return;
      try {
        details.set(sha, await fetchCommitDetail(client, owner, repo, sha));
      } catch (error) {
        errors.set(sha, errorMessage(error));
      }
    }
  });
  await Promise.all(workers);
  return { details, errors };
}
