import type { CommitTrustPolicy, FailureAction } from '../config/types.js';
import type { CheckResult, SignatureCategory, SignatureResult, SignatureType } from '../types.js';

export interface GithubCommitVerification {
  verified: boolean;
  reason: string;
  signature: string | null;
  payload: string | null;
  verified_at: string | null;
}

const REASON_MAP: Record<string, SignatureCategory> = {
  valid: 'VERIFIED',
  unsigned: 'UNSIGNED',
  unknown_key: 'UNKNOWN_SIGNING_KEY',
  bad_email: 'UNVERIFIED_EMAIL',
  unverified_email: 'UNVERIFIED_EMAIL',
  no_user: 'UNVERIFIED_EMAIL',
  bad_cert: 'INVALID_SIGNATURE',
  bad_signature: 'INVALID_SIGNATURE',
  malformed_signature: 'INVALID_SIGNATURE',
  invalid: 'INVALID_SIGNATURE',
  not_signing_key: 'INVALID_SIGNATURE',
  signing_key_revoked: 'INVALID_SIGNATURE',
  expired_key: 'EXPIRED_SIGNING_KEY',
  gpgverify_error: 'VERIFICATION_UNAVAILABLE',
  gpgverify_unavailable: 'VERIFICATION_UNAVAILABLE',
  unverified: 'VERIFICATION_UNAVAILABLE',
  signature_type_unknown: 'UNSUPPORTED_SIGNATURE',
  unknown_signature_type: 'UNSUPPORTED_SIGNATURE',
};

/**
 * Map GitHub's verification reason to a stable category, preserving the raw
 * reason for audit. Unknown reasons are never treated as success.
 */
export function categoryForGithubReason(verified: boolean, reason: string | null | undefined): SignatureCategory {
  const key = (reason ?? '').toLowerCase();
  // GitHub documents 'valid' as the only reason paired with verified=true.
  // Cross-check the pair so a contradictory or partial API response cannot
  // turn an explicitly failed signature into a pass.
  if (verified) return key === 'valid' ? 'VERIFIED' : 'VERIFICATION_UNAVAILABLE';
  if (key === 'valid') return 'VERIFICATION_UNAVAILABLE';
  return REASON_MAP[key] ?? 'VERIFICATION_UNAVAILABLE';
}

export function detectSignatureType(signature: string | null | undefined): { type: SignatureType; source: 'signature_envelope' | 'unavailable' } {
  if (!signature) return { type: 'unknown', source: 'unavailable' };
  const head = signature.slice(0, 200);
  if (head.includes('BEGIN SSH SIGNATURE')) return { type: 'ssh', source: 'signature_envelope' };
  if (head.includes('BEGIN PGP SIGNATURE')) return { type: 'gpg', source: 'signature_envelope' };
  if (head.includes('BEGIN PKCS7') || head.includes('BEGIN CMS') || head.includes('BEGIN SIGNED MESSAGE')) {
    return { type: 'smime', source: 'signature_envelope' };
  }
  // DER-encoded PKCS#7 detached signatures are base64 with `MII` prefixes.
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(signature.slice(0, 64)) && /^MII[A-Za-z0-9+/=]/.test(signature.replace(/\s+/g, ''))) {
    return { type: 'smime', source: 'signature_envelope' };
  }
  return { type: 'unknown', source: 'unavailable' };
}

/**
 * GitHub's verification payload is the signed commit object. Extracting the
 * author line from it tells us which email the signature actually covered,
 * which can differ from the commit's author field.
 */
export function signedAuthorEmailFromPayload(payload: string | null | undefined): string | null {
  if (!payload) return null;
  const line = /^author\s+.+?<([^<>\s]+@[^<>\s]+)>/m.exec(payload);
  return line?.[1]?.trim().toLowerCase() ?? null;
}

function statusFor(action: FailureAction): 'failed' | 'warned' | 'skipped' {
  if (action === 'fail') return 'failed';
  if (action === 'warn') return 'warned';
  return 'skipped';
}

export interface SignatureEvaluation {
  result: SignatureResult;
  checks: CheckResult[];
}

export function evaluateSignature(
  verification: GithubCommitVerification | null | undefined,
  policy: CommitTrustPolicy,
  subject: string,
): SignatureEvaluation {
  const notes: string[] = [];

  if (!verification) {
    const result: SignatureResult = {
      category: 'VERIFICATION_UNAVAILABLE',
      verified: false,
      githubReason: null,
      type: 'unknown',
      typeSource: 'unavailable',
      verifiedAt: null,
      signedAuthorEmail: null,
      source: 'unavailable',
      notes: ['GitHub did not return commit verification data.'],
    };
    return {
      result,
      checks: [
        {
          id: 'signature.verified',
          engine: 'signature',
          subject,
          status: 'unavailable',
          code: 'VERIFICATION_UNAVAILABLE',
          failureKey: 'verification_unavailable',
          message: 'GitHub did not return commit verification data; a signature cannot be considered verified.',
        },
      ],
    };
  }

  let category = categoryForGithubReason(verification.verified, verification.reason);
  if (category === 'VERIFIED' && !verification.signature) {
    category = 'VERIFICATION_UNAVAILABLE';
    notes.push('GitHub reported the signature as verified but returned no signature envelope.');
  }
  const detected = detectSignatureType(verification.signature);
  const result: SignatureResult = {
    category,
    verified: category === 'VERIFIED',
    githubReason: verification.reason ?? null,
    type: detected.type,
    typeSource: detected.source,
    verifiedAt: verification.verified_at ?? null,
    signedAuthorEmail: signedAuthorEmailFromPayload(verification.payload),
    source: 'github_rest',
    notes,
  };

  const checks: CheckResult[] = [];
  const required = policy.signatures.required;

  if (!required) {
    checks.push({
      id: 'signature.required',
      engine: 'signature',
      subject,
      status: 'skipped',
      code: 'SIGNATURE_NOT_REQUIRED',
      message: `Signature verification is disabled by policy. Observed category: ${category}.`,
    });
    return { result, checks };
  }

  switch (category) {
    case 'VERIFIED':
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: 'passed',
        code: 'SIGNATURE_VERIFIED',
        message: 'GitHub verified the commit signature.',
        detail: { githubReason: result.githubReason, type: result.type },
      });
      break;
    case 'UNSIGNED':
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: statusFor(policy.failurePolicy.unsigned_commit ?? 'fail'),
        code: 'UNSIGNED_COMMIT',
        failureKey: 'unsigned_commit',
        message: 'The commit is not signed.',
      });
      break;
    case 'VERIFICATION_UNAVAILABLE':
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: 'unavailable',
        code: 'VERIFICATION_UNAVAILABLE',
        failureKey: 'verification_unavailable',
        message: `GitHub could not verify the signature (reason: ${result.githubReason ?? 'unknown'}).`,
      });
      break;
    case 'UNSUPPORTED_SIGNATURE':
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: statusFor(policy.failurePolicy.invalid_signature ?? 'fail'),
        code: 'UNSUPPORTED_SIGNATURE',
        failureKey: 'invalid_signature',
        message: `GitHub does not support or recognise this signature type (reason: ${result.githubReason ?? 'unknown'}).`,
      });
      break;
    case 'UNVERIFIED_EMAIL':
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: statusFor(policy.failurePolicy.unverified_email ?? 'fail'),
        code: 'SIGNING_EMAIL_UNVERIFIED',
        failureKey: 'unverified_email',
        message: `The signing key is not associated with a GitHub-verified email (reason: ${result.githubReason ?? 'unknown'}).`,
      });
      break;
    case 'UNKNOWN_SIGNING_KEY':
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: statusFor(policy.failurePolicy.invalid_signature ?? 'fail'),
        code: 'UNKNOWN_SIGNING_KEY',
        failureKey: 'invalid_signature',
        message: 'The signing key is not registered on the signer\'s GitHub account.',
      });
      break;
    case 'EXPIRED_SIGNING_KEY':
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: statusFor(policy.failurePolicy.invalid_signature ?? 'fail'),
        code: 'EXPIRED_SIGNING_KEY',
        failureKey: 'invalid_signature',
        message: 'The signing key has expired.',
      });
      break;
    case 'INVALID_SIGNATURE':
    default:
      checks.push({
        id: 'signature.verified',
        engine: 'signature',
        subject,
        status: statusFor(policy.failurePolicy.invalid_signature ?? 'fail'),
        code: 'INVALID_SIGNATURE',
        failureKey: 'invalid_signature',
        message: `GitHub reported the signature as invalid (reason: ${result.githubReason ?? 'unknown'}).`,
      });
      break;
  }

  if (result.type === 'unknown') {
    checks.push({
      id: 'signature.type',
      engine: 'signature',
      subject,
      status: policy.signatures.requireKnownType ? 'failed' : 'skipped',
      code: policy.signatures.requireKnownType ? 'SIGNATURE_TYPE_UNKNOWN' : 'SIGNATURE_TYPE_NOT_REPORTED',
      failureKey: 'verification_unavailable',
      message: policy.signatures.requireKnownType
        ? 'The signature type could not be determined from the GitHub response.'
        : 'The signature type could not be determined; policy does not require a known type.',
    });
  } else if (!policy.signatures.acceptedTypes.includes(result.type)) {
    checks.push({
      id: 'signature.type_accepted',
      engine: 'signature',
      subject,
      status: statusFor(policy.failurePolicy.invalid_signature ?? 'fail'),
      code: 'SIGNATURE_TYPE_NOT_ACCEPTED',
      failureKey: 'invalid_signature',
      message: `Signature type ${result.type} is not in signatures.accepted_types (${policy.signatures.acceptedTypes.join(', ')}).`,
    });
  } else {
    checks.push({
      id: 'signature.type_accepted',
      engine: 'signature',
      subject,
      status: 'passed',
      code: 'SIGNATURE_TYPE_ACCEPTED',
      message: `Signature type ${result.type} is accepted.`,
    });
  }

  return { result, checks };
}
