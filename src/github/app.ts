import { createSign } from 'node:crypto';
import { CommitTrustError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { Redactor } from '../redact.js';
import { GitHubClient } from './client.js';

export interface AppCredentials {
  appId: string;
  installationId: string;
  privateKey: string;
}

interface InstallationTokenResponse {
  token: string;
  expires_at: string;
  permissions?: Record<string, string>;
  repositories?: Array<{ id: number; name: string }>;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Build a short-lived GitHub App JWT (RS256, 9 minutes). Signed locally in the
 * runner; the private key never leaves it and is never logged.
 */
export function createAppJwt(credentials: AppCredentials, nowSeconds = Math.floor(Date.now() / 1000)): string {
  if (!/^[0-9]{1,12}$/.test(credentials.appId)) {
    throw new CommitTrustError('CREDENTIALS_INVALID', 'github-app-id must be a numeric GitHub App ID');
  }
  if (!/^[0-9]{1,20}$/.test(credentials.installationId)) {
    throw new CommitTrustError('CREDENTIALS_INVALID', 'github-app-installation-id must be numeric');
  }
  if (!credentials.privateKey.includes('BEGIN') || !credentials.privateKey.includes('PRIVATE KEY')) {
    throw new CommitTrustError('CREDENTIALS_INVALID', 'github-app-private-key is not a PEM private key');
  }
  // 60s in the past absorbs runner clock skew; 9 minutes keeps us below the 10 minute maximum.
  const issuedAt = nowSeconds - 60;
  const expiresAt = nowSeconds + 540;
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat: issuedAt, exp: expiresAt, iss: credentials.appId }));
  const signingInput = `${header}.${payload}`;
  try {
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput, 'utf8');
    const signature = signer.sign(credentials.privateKey);
    return `${signingInput}.${base64url(signature)}`;
  } catch (error) {
    throw new CommitTrustError('CREDENTIALS_INVALID', 'The GitHub App private key could not sign the JWT. Check that the key is a valid PEM RSA private key.', { cause: error });
  }
}

export interface InstallationTokenResult {
  token: string;
  expiresAt: string;
  client: GitHubClient;
}

/**
 * Exchange an App JWT for a one-hour installation access token. The token is
 * held in memory only, registered with the redactor, and used for organisation
 * membership reads.
 */
export async function createInstallationClient(
  credentials: AppCredentials,
  options: {
    apiBaseUrl?: string;
    timeoutMs: number;
    maxRequests: number;
    retries: number;
    logger: Logger;
    redactor: Redactor;
    fetchImpl?: typeof fetch;
  },
): Promise<InstallationTokenResult> {
  const jwt = createAppJwt(credentials);
  options.redactor.register(jwt);

  const appClient = new GitHubClient({
    token: jwt,
    apiBaseUrl: options.apiBaseUrl,
    timeoutMs: options.timeoutMs,
    maxRequests: 5,
    retries: options.retries,
    logger: options.logger,
    fetchImpl: options.fetchImpl,
  });

  let response;
  try {
    response = await appClient.post<InstallationTokenResponse>(
      `/app/installations/${credentials.installationId}/access_tokens`,
      {},
      { accept: 'application/vnd.github+json' },
    );
  } catch (error) {
    if (error instanceof CommitTrustError && (error.code === 'API_NOT_FOUND' || error.code === 'AUTH_INVALID' || error.code === 'API_FORBIDDEN')) {
      throw new CommitTrustError(
        'CREDENTIALS_INVALID',
        'GitHub rejected the App credentials or the installation ID. Confirm the App is installed on the organisation and the installation ID is correct.',
        { cause: error },
      );
    }
    throw error;
  }

  const token = response.data?.token;
  if (!token || typeof token !== 'string') {
    throw new CommitTrustError('CREDENTIALS_INVALID', 'GitHub did not return an installation access token');
  }
  options.redactor.register(token);
  options.logger.debug('Obtained GitHub App installation token', {
    expiresAt: response.data.expires_at,
    permissions: response.data.permissions,
  });

  const client = new GitHubClient({
    token,
    apiBaseUrl: options.apiBaseUrl,
    timeoutMs: options.timeoutMs,
    maxRequests: options.maxRequests,
    retries: options.retries,
    logger: options.logger,
    fetchImpl: options.fetchImpl,
  });

  return { token, expiresAt: response.data.expires_at, client };
}
