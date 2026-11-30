import { CommitTrustError } from '../errors.js';
import type { EngineId } from '../types.js';
import { ENGINE_IDS } from '../types.js';

export interface RawInputs {
  policyFile: string;
  policySource: string;
  enforcement: 'audit' | 'enforce' | null;
  githubToken: string;
  appId: string | null;
  appInstallationId: string | null;
  appPrivateKey: string | null;
  commitShas: string | null;
  engines: EngineId[];
  maxCommits: number | null;
  maxApiRequests: number | null;
  apiTimeoutMs: number | null;
  dnsTimeoutMs: number | null;
  overallTimeoutMs: number;
  retries: number | null;
  reportFormat: 'json' | 'sarif';
  reportPath: string;
  postStatus: boolean;
  statusContext: string;
  debug: boolean;
}

function parseBoolean(name: string, value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = value.toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new CommitTrustError('INPUT_INVALID', `${name} must be "true" or "false" (received "${value}")`);
}

function parseInteger(name: string, value: string | undefined, min: number, max: number): number | null {
  if (value === undefined) return null;
  if (!/^[0-9]+$/.test(value)) throw new CommitTrustError('INPUT_INVALID', `${name} must be a positive integer (received "${value}")`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new CommitTrustError('INPUT_INVALID', `${name} must be between ${min} and ${max} (received "${value}")`);
  }
  return parsed;
}

export function parseEngines(value: string | undefined): EngineId[] {
  if (!value || value.toLowerCase() === 'all') return [...ENGINE_IDS];
  const parts = value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const invalid = parts.filter((part) => !(ENGINE_IDS as readonly string[]).includes(part));
  if (invalid.length > 0 || parts.length === 0) {
    throw new CommitTrustError('INPUT_INVALID', `engines must be "all" or a comma-separated subset of ${ENGINE_IDS.join(', ')}`);
  }
  return ENGINE_IDS.filter((engine) => parts.includes(engine));
}

function parseStatusContext(value: string | undefined): string {
  const context = value ?? 'commit-trust';
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(context)) {
    throw new CommitTrustError('INPUT_INVALID', 'status-context must be 1-100 characters of [A-Za-z0-9._/-]');
  }
  return context;
}

function parseReportPath(value: string | undefined): string {
  const input = value ?? '_commit-trust';
  if (input.length > 300) throw new CommitTrustError('INPUT_INVALID', 'report-path is too long');
  if (/[\u0000-\u001f\u007f]/.test(input)) throw new CommitTrustError('INPUT_INVALID', 'report-path must not contain control characters');
  if (/^[A-Za-z]:/.test(input) || input.startsWith('/') || input.split(/[\\/]/).includes('..')) {
    throw new CommitTrustError('INPUT_INVALID', 'report-path must be a relative directory without ".."');
  }
  return input;
}

export function parseInputs(env: NodeJS.ProcessEnv = process.env): RawInputs {
  const get = (name: string): string | undefined => {
    const value = env[`INPUT_${name.toUpperCase()}`];
    if (value === undefined) return undefined;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  };

  const enforcementRaw = get('enforcement');
  let enforcement: 'audit' | 'enforce' | null = null;
  if (enforcementRaw !== undefined) {
    const normalized = enforcementRaw.toLowerCase();
    if (normalized !== 'true' && normalized !== 'false') {
      throw new CommitTrustError('INPUT_INVALID', 'enforcement must be "true" or "false"');
    }
    enforcement = normalized === 'true' ? 'enforce' : 'audit';
  }

  const reportFormat = (get('report-format') ?? 'json').toLowerCase();
  if (reportFormat !== 'json' && reportFormat !== 'sarif') {
    throw new CommitTrustError('INPUT_INVALID', 'report-format must be "json" or "sarif"');
  }

  const token = get('github-token') ?? env.GITHUB_TOKEN ?? '';

  return {
    policyFile: get('policy-file') ?? '.github/commit-trust.yml',
    policySource: get('policy-source') ?? 'base-ref',
    enforcement,
    githubToken: token,
    appId: get('github-app-id') ?? null,
    appInstallationId: get('github-app-installation-id') ?? null,
    appPrivateKey: get('github-app-private-key') ?? null,
    commitShas: get('commit-shas') ?? null,
    engines: parseEngines(get('engines')),
    maxCommits: parseInteger('max-commits', get('max-commits'), 1, 1000),
    maxApiRequests: parseInteger('max-api-requests', get('max-api-requests'), 10, 5000),
    apiTimeoutMs: parseInteger('api-timeout', get('api-timeout'), 1000, 120000),
    dnsTimeoutMs: parseInteger('dns-timeout', get('dns-timeout'), 500, 60000),
    overallTimeoutMs: parseInteger('overall-timeout', get('overall-timeout'), 5000, 3_600_000) ?? 300_000,
    retries: parseInteger('retries', get('retries'), 0, 5),
    reportFormat,
    reportPath: parseReportPath(get('report-path')),
    postStatus: parseBoolean('post-status', get('post-status'), false),
    statusContext: parseStatusContext(get('status-context')),
    debug: parseBoolean('debug', get('debug'), false),
  };
}

export function appCredentialState(inputs: RawInputs): { complete: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!inputs.appId) missing.push('github-app-id');
  if (!inputs.appInstallationId) missing.push('github-app-installation-id');
  if (!inputs.appPrivateKey) missing.push('github-app-private-key');
  return { complete: missing.length === 0, missing };
}
