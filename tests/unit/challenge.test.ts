import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  challengeEquals,
  challengeRecordName,
  challengeValue,
  generateChallengeToken,
  normalizeChallengeInput,
  TOKEN_PATTERN,
} from '../../src/domain/challenge.js';

describe('domain challenge tokens', () => {
  it('generates 256-bit base64url tokens', () => {
    const tokens = new Set<string>();
    for (let index = 0; index < 50; index += 1) {
      const token = generateChallengeToken();
      assert.match(token, TOKEN_PATTERN);
      assert.equal(token.length, 43);
      tokens.add(token);
    }
    assert.equal(tokens.size, 50, 'tokens must not repeat');
  });

  it('builds the documented record name and value', () => {
    const token = generateChallengeToken();
    assert.equal(challengeRecordName('acme.com'), '_commit-trust.acme.com');
    assert.equal(challengeValue(token), `commit-trust-verification=${token}`);
  });

  it('rejects invalid prefixes and tokens', () => {
    assert.throws(() => challengeRecordName('acme.com', 'bad prefix'));
    assert.throws(() => challengeValue('too-short'));
    assert.throws(() => normalizeChallengeInput('commit-trust-verification=short'));
  });

  it('compares values without prefix truncation tricks', () => {
    const token = generateChallengeToken();
    assert.equal(challengeEquals(`commit-trust-verification=${token}`, `commit-trust-verification=${token}`), true);
    assert.equal(challengeEquals(`commit-trust-verification=${token}x`, `commit-trust-verification=${token}`), false);
    assert.equal(challengeEquals(token, `commit-trust-verification=${token}`), false);
    assert.equal(challengeEquals('', ''), true);
  });

  it('accepts a bare token or a full value', () => {
    const token = generateChallengeToken();
    assert.equal(normalizeChallengeInput(token), token);
    assert.equal(normalizeChallengeInput(`commit-trust-verification=${token}`), token);
  });
});
