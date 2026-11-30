import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  categoryForGithubReason,
  detectSignatureType,
  evaluateSignature,
  signedAuthorEmailFromPayload,
} from '../../src/signature/evaluate.js';
import { makePolicy } from '../helpers/factories.js';

describe('GitHub verification reason mapping', () => {
  it('maps every documented reason to a stable category', () => {
    const cases: Array<[string, string]> = [
      ['unsigned', 'UNSIGNED'],
      ['unknown_key', 'UNKNOWN_SIGNING_KEY'],
      ['bad_email', 'UNVERIFIED_EMAIL'],
      ['unverified_email', 'UNVERIFIED_EMAIL'],
      ['no_user', 'UNVERIFIED_EMAIL'],
      ['bad_cert', 'INVALID_SIGNATURE'],
      ['bad_signature', 'INVALID_SIGNATURE'],
      ['malformed_signature', 'INVALID_SIGNATURE'],
      ['invalid', 'INVALID_SIGNATURE'],
      ['not_signing_key', 'INVALID_SIGNATURE'],
      ['signing_key_revoked', 'INVALID_SIGNATURE'],
      ['expired_key', 'EXPIRED_SIGNING_KEY'],
      ['gpgverify_error', 'VERIFICATION_UNAVAILABLE'],
      ['gpgverify_unavailable', 'VERIFICATION_UNAVAILABLE'],
      ['unverified', 'VERIFICATION_UNAVAILABLE'],
      ['signature_type_unknown', 'UNSUPPORTED_SIGNATURE'],
      ['unknown_signature_type', 'UNSUPPORTED_SIGNATURE'],
    ];
    for (const [reason, expected] of cases) {
      assert.equal(categoryForGithubReason(false, reason), expected, reason);
    }
    assert.equal(categoryForGithubReason(true, 'valid'), 'VERIFIED');
  });

  it('never treats a contradictory verified/reason pair as success', () => {
    assert.equal(categoryForGithubReason(true, 'something-new'), 'VERIFICATION_UNAVAILABLE');
    assert.equal(categoryForGithubReason(false, 'valid'), 'VERIFICATION_UNAVAILABLE');
    assert.equal(categoryForGithubReason(false, 'something-new'), 'VERIFICATION_UNAVAILABLE');
    assert.equal(categoryForGithubReason(false, null), 'VERIFICATION_UNAVAILABLE');
  });
});

describe('signature type detection', () => {
  it('detects SSH, GPG and S/MIME envelopes', () => {
    assert.equal(detectSignatureType('-----BEGIN SSH SIGNATURE-----\nabc').type, 'ssh');
    assert.equal(detectSignatureType('-----BEGIN PGP SIGNATURE-----\nabc').type, 'gpg');
    assert.equal(detectSignatureType('-----BEGIN PKCS7-----\nabc').type, 'smime');
    assert.equal(detectSignatureType('MIIBszCCARygAwIBAgIJAK').type, 'smime');
  });

  it('reports unknown rather than guessing', () => {
    const result = detectSignatureType('opaque-signature-blob');
    assert.equal(result.type, 'unknown');
    assert.equal(result.source, 'unavailable');
    assert.equal(detectSignatureType(null).type, 'unknown');
  });
});

describe('signed payload parsing', () => {
  it('extracts the email covered by the signature', () => {
    const payload = 'tree abc\nparent def\nauthor Alice <Alice@Acme.com> 1700000000 +0000\n\nmsg';
    assert.equal(signedAuthorEmailFromPayload(payload), 'alice@acme.com');
    assert.equal(signedAuthorEmailFromPayload('no author line'), null);
    assert.equal(signedAuthorEmailFromPayload(null), null);
  });
});

describe('signature evaluation', () => {
  const policy = makePolicy();

  it('passes a GitHub-verified SSH signature', () => {
    const { result, checks } = evaluateSignature(
      {
        verified: true,
        reason: 'valid',
        signature: '-----BEGIN SSH SIGNATURE-----',
        payload: 'author Alice <alice@acme.com> 1 +0000',
        verified_at: '2024-01-01T00:00:00Z',
      },
      policy,
      'a'.repeat(40),
    );
    assert.equal(result.category, 'VERIFIED');
    assert.equal(result.type, 'ssh');
    assert.equal(result.signedAuthorEmail, 'alice@acme.com');
    assert.equal(checks.filter((check) => check.status === 'failed').length, 0);
  });

  it('fails unsigned commits in enforce policy', () => {
    const { result, checks } = evaluateSignature(
      { verified: false, reason: 'unsigned', signature: null, payload: null, verified_at: null },
      policy,
      'b'.repeat(40),
    );
    assert.equal(result.category, 'UNSIGNED');
    assert.equal(result.verified, false);
    assert.ok(checks.some((check) => check.status === 'failed' && check.code === 'UNSIGNED_COMMIT'));
  });

  it('never treats a present-but-invalid signature as verified', () => {
    for (const reason of ['bad_cert', 'not_signing_key', 'expired_key', 'unknown_key', 'unverified_email', 'gpgverify_error']) {
      const { result, checks } = evaluateSignature(
        { verified: false, reason, signature: '-----BEGIN PGP SIGNATURE-----', payload: null, verified_at: null },
        policy,
        'c'.repeat(40),
      );
      assert.notEqual(result.category, 'VERIFIED');
      const verified = checks.find((check) => check.id === 'signature.verified');
      assert.notEqual(verified?.status, 'passed', reason);
      assert.notEqual(verified?.status, 'delegated', reason);
    }
  });

  it('reports unavailable verification as unavailable, not failed or passed', () => {
    const { checks } = evaluateSignature(null, policy, 'd'.repeat(40));
    const check = checks.find((entry) => entry.id === 'signature.verified');
    assert.equal(check?.status, 'unavailable');
    assert.equal(check?.failureKey, 'verification_unavailable');
  });

  it('honours accepted_types and require_known_type', () => {
    const gpgOnly = makePolicy({ signatures: { accepted_types: ['gpg'] } });
    const { checks } = evaluateSignature(
      { verified: true, reason: 'valid', signature: '-----BEGIN SSH SIGNATURE-----', payload: null, verified_at: null },
      gpgOnly,
      'e'.repeat(40),
    );
    assert.ok(checks.some((check) => check.status === 'failed' && check.code === 'SIGNATURE_TYPE_NOT_ACCEPTED'));

    const unknownRequired = makePolicy({ signatures: { require_known_type: true } });
    const unknown = evaluateSignature(
      { verified: true, reason: 'valid', signature: 'opaque', payload: null, verified_at: null },
      unknownRequired,
      'f'.repeat(40),
    );
    assert.ok(unknown.checks.some((check) => check.status === 'failed' && check.code === 'SIGNATURE_TYPE_UNKNOWN'));
  });

  it('does not accept verified=true without a signature envelope', () => {
    const { result, checks } = evaluateSignature(
      { verified: true, reason: 'valid', signature: null, payload: null, verified_at: null },
      policy,
      '3'.repeat(40),
    );
    assert.equal(result.category, 'VERIFICATION_UNAVAILABLE');
    assert.equal(result.verified, false);
    assert.notEqual(checks.find((check) => check.id === 'signature.verified')?.status, 'passed');
  });

  it('does not accept a verified flag paired with a failure reason', () => {
    const { result, checks } = evaluateSignature(
      { verified: true, reason: 'bad_signature', signature: '-----BEGIN PGP SIGNATURE-----', payload: null, verified_at: null },
      policy,
      '4'.repeat(40),
    );
    assert.equal(result.category, 'VERIFICATION_UNAVAILABLE');
    assert.notEqual(checks.find((check) => check.id === 'signature.verified')?.status, 'passed');
  });

  it('downgrades a failure only when the failure policy says warn', () => {
    const warnPolicy = makePolicy({ failure_policy: { unsigned_commit: 'warn' } });
    const { checks } = evaluateSignature(
      { verified: false, reason: 'unsigned', signature: null, payload: null, verified_at: null },
      warnPolicy,
      '1'.repeat(40),
    );
    assert.equal(checks.find((check) => check.id === 'signature.verified')?.status, 'warned');
  });

  it('skips signature enforcement when the policy disables it but still reports the observation', () => {
    const optional = makePolicy({ signatures: { required: false } });
    const { result, checks } = evaluateSignature(
      { verified: false, reason: 'unsigned', signature: null, payload: null, verified_at: null },
      optional,
      '2'.repeat(40),
    );
    assert.equal(result.category, 'UNSIGNED');
    assert.equal(checks[0]?.status, 'skipped');
  });
});
