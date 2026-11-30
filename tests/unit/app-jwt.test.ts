import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { createAppJwt, createInstallationClient } from '../../src/github/app.js';
import { Redactor } from '../../src/redact.js';
import { Logger } from '../../src/logger.js';
import { CommitTrustError } from '../../src/errors.js';
import { createFetchMock } from '../helpers/factories.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('GitHub App JWT', () => {
  it('creates a verifiable RS256 JWT with a bounded lifetime', () => {
    const now = 1_700_000_000;
    const jwt = createAppJwt({ appId: '12345', installationId: '678', privateKey: pem }, now);
    const [header, payload, signature] = jwt.split('.');
    assert.ok(header && payload && signature);
    assert.deepEqual(decodePart(header), { alg: 'RS256', typ: 'JWT' });
    const claims = decodePart(payload);
    assert.equal(claims.iss, '12345');
    assert.equal(claims.iat, now - 60);
    assert.equal(claims.exp, now + 540);
    assert.equal(Number(claims.exp) - Number(claims.iat), 600);

    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${header}.${payload}`);
    assert.equal(verifier.verify(publicKey, Buffer.from(signature, 'base64url')), true);
  });

  it('rejects malformed identifiers and keys without leaking the key', () => {
    assert.throws(() => createAppJwt({ appId: 'abc', installationId: '1', privateKey: pem }), CommitTrustError);
    assert.throws(() => createAppJwt({ appId: '1', installationId: 'x', privateKey: pem }), CommitTrustError);
    try {
      createAppJwt({ appId: '1', installationId: '1', privateKey: 'not-a-key' });
      assert.fail('expected an error');
    } catch (error) {
      assert.ok(error instanceof CommitTrustError);
      assert.equal(error.message.includes('not-a-key'), false);
    }
  });
});

describe('installation token exchange', () => {
  it('exchanges the JWT for an installation token and scopes it to the new client', async () => {
    const installationToken = ['ghs', 'installation_token_value_123456'].join('_');
    const { fetchImpl, calls } = createFetchMock([
      {
        method: 'POST',
        url: (url) => url.endsWith('/app/installations/678/access_tokens'),
        body: { token: installationToken, expires_at: '2024-01-01T01:00:00Z', permissions: { members: 'read' } },
      },
      {
        method: 'GET',
        url: (url) => url.endsWith('/orgs/acme/memberships/alice'),
        body: { state: 'active', role: 'member' },
      },
    ]);
    const redactor = new Redactor();
    const result = await createInstallationClient(
      { appId: '12345', installationId: '678', privateKey: pem },
      {
        timeoutMs: 1000,
        maxRequests: 10,
        retries: 0,
        logger: new Logger(redactor, false),
        redactor,
        fetchImpl,
      },
    );
    assert.match(result.token, /^ghs_/);
    const authHeader = calls[0]?.headers.authorization;
    assert.match(String(authHeader), /^Bearer eyJ/);
    const membership = await result.client.get<{ state: string }>('/orgs/acme/memberships/alice');
    assert.equal(membership.data.state, 'active');
    assert.equal(calls[1]?.headers.authorization, `Bearer ${result.token}`);
    assert.equal(redactor.redact(`leaked ${installationToken}`), 'leaked [REDACTED]');
  });

  it('converts rejected credentials into a clear CREDENTIALS_INVALID error', async () => {
    const { fetchImpl } = createFetchMock([
      { method: 'POST', url: (url) => url.endsWith('/access_tokens'), status: 401, body: { message: 'Bad credentials' } },
    ]);
    await assert.rejects(
      () =>
        createInstallationClient(
          { appId: '12345', installationId: '678', privateKey: pem },
          {
            timeoutMs: 1000,
            maxRequests: 10,
            retries: 0,
            logger: new Logger(new Redactor(), false),
            redactor: new Redactor(),
            fetchImpl,
          },
        ),
      (error: unknown) => error instanceof CommitTrustError && error.code === 'CREDENTIALS_INVALID',
    );
  });
});
