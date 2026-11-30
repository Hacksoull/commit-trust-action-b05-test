import type { CommitTrustPolicy, FailureAction } from '../config/types.js';
import { parseEmail } from '../lib/email.js';
import { matchAllowedDomain } from '../lib/domain.js';
import type { CheckResult, CommitIdentity, GitHubActor, IdentityEvaluation } from '../types.js';

function statusFor(action: FailureAction): 'failed' | 'warned' | 'skipped' {
  if (action === 'fail') return 'failed';
  if (action === 'warn') return 'warned';
  return 'skipped';
}

export function isBotActor(actor: GitHubActor | null | undefined): boolean {
  if (!actor?.login) return false;
  const type = (actor.type ?? '').toLowerCase();
  // GitHub never permits "[" in a user login, and a Bot account is reported as
  // type "Bot". When GitHub supplies a type, trust it over the name. The login
  // suffix is only a fallback for payloads that omit the type field.
  if (type) return type === 'bot' && actor.login.toLowerCase().endsWith('[bot]');
  return actor.login.toLowerCase().endsWith('[bot]');
}

export function botExceptionFor(actor: GitHubActor | null | undefined, policy: CommitTrustPolicy): { login: string; reason: string | null } | null {
  if (!actor?.login || !isBotActor(actor)) return null;
  const key = actor.login.toLowerCase();
  return policy.exceptions.allowedBots.find((bot) => bot.login.toLowerCase() === key) ?? null;
}

export function emailExceptionFor(email: string, policy: CommitTrustPolicy): { email: string; reason: string | null } | null {
  const key = email.toLowerCase();
  return policy.exceptions.allowedEmails.find((entry) => entry.email === key) ?? null;
}

export interface IdentityInput {
  role: 'author' | 'committer' | 'signer';
  identity: CommitIdentity;
  /** Actor associated by GitHub with this role, when known. */
  actor: GitHubActor | null;
  policy: CommitTrustPolicy;
  subject: string;
}

/**
 * Evaluate one identity role independently. Author, committer and signer are
 * never conflated: each produces its own checks and its own approval result.
 */
export function evaluateIdentity(input: IdentityInput): IdentityEvaluation {
  const { role, identity, actor, policy, subject } = input;
  const checks: CheckResult[] = [];
  const prefix = `identity.${role}`;
  let parsedDomain: string | null = null;
  let emailValid = false;
  const bot = botExceptionFor(actor, policy);

  if (!identity.email) {
    checks.push({
      id: `${prefix}.email`,
      engine: 'identity',
      subject,
      status: bot ? 'skipped' : statusFor(policy.failurePolicy.unverified_email ?? 'fail'),
      code: bot ? 'IDENTITY_BOT_EMAIL_SKIPPED' : 'IDENTITY_EMAIL_MISSING',
      failureKey: bot ? undefined : 'unverified_email',
      message: bot
        ? `Bot identities do not require a syntactically valid email address (${bot.login} is a configured exception).`
        : `The ${role} identity has no email address.`,
    });
  } else {
    try {
      parsedDomain = parseEmail(identity.email).domain;
      emailValid = true;
      checks.push({
        id: `${prefix}.email`,
        engine: 'identity',
        subject,
        status: 'passed',
        code: 'IDENTITY_EMAIL_VALID',
        message: `The ${role} email address is syntactically valid.`,
      });
    } catch (error) {
      checks.push({
        id: `${prefix}.email`,
        engine: 'identity',
        subject,
        status: bot ? 'skipped' : statusFor(policy.failurePolicy.unverified_email ?? 'fail'),
        code: bot ? 'IDENTITY_BOT_EMAIL_SKIPPED' : 'IDENTITY_EMAIL_INVALID',
        failureKey: bot ? undefined : 'unverified_email',
        message: bot
          ? `Bot identities do not require a syntactically valid email address (${bot.login} is a configured exception).`
          : `The ${role} email address is not valid: ${(error as Error).message}.`,
      });
    }
  }

  const login = actor?.login ?? null;
  const githubAccountLinked = Boolean(login);

  if (policy.identity.requireVerifiedGithubIdentity) {
    checks.push({
      id: `${prefix}.github_identity`,
      engine: 'identity',
      subject,
      status: githubAccountLinked ? 'passed' : statusFor(policy.failurePolicy.unverified_email ?? 'fail'),
      code: githubAccountLinked ? 'GITHUB_IDENTITY_LINKED' : 'GITHUB_IDENTITY_UNLINKED',
      failureKey: githubAccountLinked ? undefined : 'unverified_email',
      message: githubAccountLinked
        ? `GitHub linked the ${role} email to account ${login}.`
        : `GitHub did not link the ${role} email to a GitHub account. GitHub only links addresses it has verified (or a GitHub noreply address).`,
    });
  } else {
    checks.push({
      id: `${prefix}.github_identity`,
      engine: 'identity',
      subject,
      status: 'skipped',
      code: 'GITHUB_IDENTITY_OPTIONAL',
      message: 'require_verified_github_identity is disabled by policy.',
    });
  }

  if (policy.identity.requireGithubAccount && !githubAccountLinked) {
    checks.push({
      id: `${prefix}.github_account`,
      engine: 'identity',
      subject,
      status: statusFor(policy.failurePolicy.unverified_email ?? 'fail'),
      code: 'GITHUB_ACCOUNT_MISSING',
      failureKey: 'unverified_email',
      message: `The ${role} identity does not resolve to a GitHub account.`,
    });
  }

  const allowlistConfigured =
    policy.identity.allowedDomains.length > 0 ||
    policy.identity.allowedEmails.length > 0 ||
    policy.identity.allowedGithubUsers.length > 0 ||
    policy.exceptions.allowedEmails.length > 0;

  let approved: boolean | null = null;
  let matchedBy: string | null = null;

  if (bot) {
    approved = true;
    matchedBy = 'allowed_bot';
    checks.push({
      id: `${prefix}.allowed`,
      engine: 'identity',
      subject,
      status: 'passed',
      code: 'IDENTITY_BOT_EXCEPTION',
      message: `Account ${bot.login} is an explicitly configured bot exception${bot.reason ? ` (${bot.reason})` : ''}.`,
    });
  } else if (emailValid && identity.email) {
    const normalizedEmail = identity.email.toLowerCase();
    const exception = emailExceptionFor(normalizedEmail, policy);
    const allowedDomain = parsedDomain ? matchAllowedDomain(parsedDomain, policy.identity.allowedDomains, policy.domainVerification.allowSubdomains) : null;
    const allowedUser = login ? policy.identity.allowedGithubUsers.some((user) => user.toLowerCase() === login.toLowerCase()) : false;

    if (exception) {
      approved = true;
      matchedBy = 'exception_email';
      checks.push({
        id: `${prefix}.allowed`,
        engine: 'identity',
        subject,
        status: 'passed',
        code: 'IDENTITY_EMAIL_EXCEPTION',
        message: `Email ${normalizedEmail} is an explicitly configured exception${exception.reason ? ` (${exception.reason})` : ''}.`,
      });
    } else if (policy.identity.allowedEmails.includes(normalizedEmail)) {
      approved = true;
      matchedBy = 'allowed_email';
      checks.push({
        id: `${prefix}.allowed`,
        engine: 'identity',
        subject,
        status: 'passed',
        code: 'IDENTITY_EMAIL_ALLOWED',
        message: `Email ${normalizedEmail} is explicitly allowed.`,
      });
    } else if (allowedDomain) {
      approved = true;
      matchedBy = 'allowed_domain';
      checks.push({
        id: `${prefix}.allowed`,
        engine: 'identity',
        subject,
        status: 'passed',
        code: 'IDENTITY_DOMAIN_ALLOWED',
        message: `Email domain ${allowedDomain} is allowed by policy. Domain control is verified separately.`,
        detail: { domain: allowedDomain },
      });
    } else if (allowedUser) {
      approved = true;
      matchedBy = 'allowed_github_user';
      checks.push({
        id: `${prefix}.allowed`,
        engine: 'identity',
        subject,
        status: 'passed',
        code: 'IDENTITY_USER_ALLOWED',
        message: `GitHub account ${login} is explicitly allowed.`,
      });
    } else if (!allowlistConfigured) {
      checks.push({
        id: `${prefix}.allowed`,
        engine: 'identity',
        subject,
        status: 'skipped',
        code: 'IDENTITY_ALLOWLIST_NOT_CONFIGURED',
        message: 'No email, domain or user allowlist is configured, so approval is not asserted by this check.',
      });
    } else {
      approved = false;
      checks.push({
        id: `${prefix}.allowed`,
        engine: 'identity',
        subject,
        status: statusFor(parsedDomain && policy.identity.allowedDomains.length > 0 ? policy.failurePolicy.unapproved_domain ?? 'fail' : policy.failurePolicy.unverified_email ?? 'fail'),
        code: 'IDENTITY_NOT_APPROVED',
        failureKey: parsedDomain && policy.identity.allowedDomains.length > 0 ? 'unapproved_domain' : 'unverified_email',
        message: `The ${role} identity is not permitted by any configured allowlist.`,
      });
    }
  } else if (allowlistConfigured) {
    approved = false;
    checks.push({
      id: `${prefix}.allowed`,
      engine: 'identity',
      subject,
      status: statusFor(policy.failurePolicy.unverified_email ?? 'fail'),
      code: 'IDENTITY_NOT_APPROVED',
      failureKey: 'unverified_email',
      message: `The ${role} identity cannot be approved because its email address is missing or invalid.`,
    });
  }

  return {
    role,
    name: identity.name,
    email: identity.email,
    emailDomain: parsedDomain,
    emailValid,
    githubLogin: login,
    githubId: actor?.id ?? null,
    githubAccountLinked,
    approved,
    matchedBy,
    checks,
  };
}
