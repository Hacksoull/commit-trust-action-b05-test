import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { domainMatches, isValidDomain, matchAllowedDomain, parseDomain } from '../../src/lib/domain.js';

describe('domain parsing', () => {
  it('accepts ordinary and internationalised domains', () => {
    assert.equal(parseDomain('acme.com').ascii, 'acme.com');
    assert.equal(parseDomain('ACME.COM').ascii, 'acme.com');
    assert.equal(parseDomain('acme.com.').ascii, 'acme.com');
    assert.equal(parseDomain('münchen.de').ascii, 'xn--mnchen-3ya.de');
  });

  it('rejects deceptive and malformed input', () => {
    for (const value of [
      '',
      'localhost',
      'acme',
      'acme..com',
      '.acme.com',
      'acme.com ',
      ' acme.com',
      'acme.com/evil',
      'acme.com@evil.example',
      'user@acme.com',
      'acme.com\u0000.example',
      'a'.repeat(64) + '.com',
      'acme.123',
    ]) {
      assert.equal(isValidDomain(value), false, `expected ${JSON.stringify(value)} to be invalid`);
    }
  });
});

describe('domain matching', () => {
  it('never accepts a suffix-lookalike domain', () => {
    assert.equal(domainMatches('acme.com.attacker.example', 'acme.com', false), false);
    assert.equal(domainMatches('acme.com.attacker.example', 'acme.com', true), false);
    assert.equal(domainMatches('notacme.com', 'acme.com', true), false);
    assert.equal(domainMatches('evil-acme.com', 'acme.com', true), false);
  });

  it('matches exact domains regardless of case and root dot', () => {
    assert.equal(domainMatches('ACME.com.', 'acme.com', false), true);
  });

  it('honours the explicit subdomain setting on label boundaries', () => {
    assert.equal(domainMatches('mail.acme.com', 'acme.com', false), false);
    assert.equal(domainMatches('mail.acme.com', 'acme.com', true), true);
    assert.equal(domainMatches('a.b.acme.com', 'acme.com', true), true);
    assert.equal(domainMatches('acme.co.uk', 'acme.co.uk', false), true);
  });

  it('returns the configured base domain that matched', () => {
    assert.equal(matchAllowedDomain('mail.acme.com', ['example.org', 'acme.com'], true), 'acme.com');
    assert.equal(matchAllowedDomain('mail.acme.com', ['acme.com'], false), null);
    assert.equal(matchAllowedDomain('acme.com.attacker.example', ['acme.com'], true), null);
  });
});
