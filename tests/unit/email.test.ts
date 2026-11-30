import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emailDomain, isGitHubNoreply, isValidEmail, parseEmail, redactEmail } from '../../src/lib/email.js';

describe('email parsing', () => {
  it('normalises the domain but preserves local-part case', () => {
    const parsed = parseEmail('Alice.Smith@ACME.com');
    assert.equal(parsed.address, 'Alice.Smith@acme.com');
    assert.equal(parsed.domain, 'acme.com');
    assert.equal(parsed.local, 'Alice.Smith');
  });

  it('accepts GitHub noreply addresses', () => {
    assert.equal(isValidEmail('12345+alice@users.noreply.github.com'), true);
    assert.equal(isGitHubNoreply('12345+alice@users.noreply.github.com'), true);
    assert.equal(isGitHubNoreply('alice@acme.com'), false);
  });

  it('rejects ambiguous or attacker-controlled forms', () => {
    for (const value of [
      '',
      'alice',
      'alice@',
      '@acme.com',
      'alice@@acme.com',
      'alice@acme',
      'Alice <alice@acme.com>',
      'alice@acme.com, bob@acme.com',
      'alice smith@acme.com',
      'alice@acme.com\t',
      'ali..ce@acme.com',
      '.alice@acme.com',
      'alice.@acme.com',
      `${'a'.repeat(65)}@acme.com`,
      'alice@acme.com\u0000',
    ]) {
      assert.equal(isValidEmail(value), false, `expected ${JSON.stringify(value)} to be invalid`);
    }
  });

  it('extracts the domain and redacts the local part', () => {
    assert.equal(emailDomain('alice@acme.com'), 'acme.com');
    assert.equal(emailDomain('not-an-email'), null);
    assert.equal(redactEmail('alice@acme.com'), '***@acme.com');
    assert.equal(redactEmail('nonsense'), '***');
  });
});
