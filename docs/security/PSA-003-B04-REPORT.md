# PSA-003 / B-04 — Live DNS Domain Ownership Validation

## Scope

This report records live DNS ownership verification for Commit Trust using a dedicated Cloudflare-managed TXT record under `posture.technology`.

Positive verification has been completed. Destructive negative tests have not yet been run, and the TXT record remains published for those later scenarios.

No credentials or unnecessary challenge values are included in this report.

## Implementation Review

Relevant implementation files:

- `src/domain/challenge.ts`
- `src/domain/dns.ts`
- `src/domain/verify.ts`
- `src/action/inputs.ts`
- `src/config/policy.ts`
- `src/lib/domain.ts`
- `schema/commit-trust.schema.json`
- `action.yml`
- DNS-related unit and security tests

Key behavior:

- Challenge tokens are generated locally with 256 bits of CSPRNG entropy and base64url encoding.
- The default TXT record name is `_commit-trust.<domain>`.
- The default TXT value format is `commit-trust-verification=<token>`.
- The Action reads the expected token from the protected policy; it does not generate a challenge at runtime.
- Matching is exact via `timingSafeEqual`, not substring matching.
- Multiple TXT records are supported; any exact expected value satisfies the check.
- DNS failures are classified and fail closed.
- Challenge expiration is not supported; rotation/removal is the revocation mechanism.
- No POSTURE-hosted DNS verification service is used.

## DNS Record Specification

| Item | Value |
|---|---|
| Authoritative DNS provider | Cloudflare |
| Authoritative nameservers | `courtney.ns.cloudflare.com`, `tate.ns.cloudflare.com` |
| Zone | `posture.technology` |
| Verified domain | `b04-test.posture.technology` |
| Record type | `TXT` |
| Record name | `_commit-trust.b04-test.posture.technology` |
| TTL | `60` seconds |
| Expected value format | `commit-trust-verification=<token>` |
| Expected-value digest | `sha256:58348d85c4e09ce3` |
| Proxy status | DNS only; TXT records are not proxied |

The actual challenge token is intentionally omitted from this report. The digest above is the value recorded by Commit Trust from the configured policy.

## Public Resolver Evidence

The record was queried through two public resolvers and directly against an authoritative Cloudflare nameserver before the Action run.

Sanitized observations:

```text
Resolver 1.1.1.1:
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"

Resolver 8.8.8.8:
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"

Authoritative Cloudflare nameserver courtney.ns.cloudflare.com:
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"
```

Both public resolvers returned the exact expected value. No CNAME was used, and the record was visible at the requested name with TTL 60.

## Positive Live Test

Workflow:

- `.github/workflows/psa-003-b04-domain-positive.yml`
- Trigger: `workflow_dispatch`
- Runner: GitHub-hosted `ubuntu-latest`
- Permissions: `contents: read`
- DNS implementation: real Node `dns.promises.Resolver`
- DNS mock: none
- Policy: `security/psa-003-b04-policy.yml`
- Domain under verification: `b04-test.posture.technology`

Workflow run:

- URL: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46625665339
- Result: `passed`
- Verified: `true`
- Commits evaluated: 1
- Domain checks: 1 passed
- Errors: none

Sanitized Action output:

```text
::info::Commit Trust result {"result":"passed","commits":1,"failedCommits":0,"requiredFailures":0,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b04-positive/commit-trust-report.json"}
```

Sanitized validation output:

```json
{"result":"passed","enforcement":"enforce","engines":{"executed":["domain"],"delegated":["signature","identity","membership"]},"domains":[{"domain":"b04-test.posture.technology","status":"DOMAIN_VERIFIED","recordName":"_commit-trust.b04-test.posture.technology","recordPresent":true,"source":"dns","expectedValueDigest":"58348d85c4e09ce3","observedCount":1}],"errors":[]}
```

Job summary:

```text
Commit Trust — ✅ PASSED

Mode: enforce · Policy: security/psa-003-b04-policy.yml @ file
Repository: Posture-Cybersecurity/commit-trust-action · Event: workflow_dispatch · Commits: 1 (1 passed, 0 failed)
Commit discovery: commit_shas_input (1 commits)

Result    Passed    Failed    Warned    Skipped    Delegated    Unavailable
All checks 1         0         0         0          3            0

Commit      Subject                                 Signature                Identity  Domain  Membership  Result
cf608d3a1d57 docs: close out PSA-002 branch cleanup  VERIFICATION_UNAVAILABLE  —         ✅       —          ✅
```

## Expected vs Actual

| Check | Expected | Actual | Result |
|---|---|---|---|
| Record exists at exact name | Present | `recordPresent: true` | Pass |
| Public DNS resolver returns expected TXT value | Exact match | Exact match; one observed value | Pass |
| Commit Trust verifies domain | `DOMAIN_VERIFIED` | `DOMAIN_VERIFIED` | Pass |
| Action result | `passed` | `passed` | Pass |
| Errors | None | None | Pass |

## DNS Propagation Observations

- The record was published before this test and was visible through Cloudflare `1.1.1.1`, Google `8.8.8.8`, and directly through an authoritative Cloudflare nameserver.
- TTL was `60` seconds.
- No propagation delay was observed at the time of the positive test.
- Later negative tests involving removal must wait for resolver caches to expire and must not treat an immediate stale positive as a configuration failure.

## Security Findings

- TXT values are compared exactly, not by substring.
- Unrelated TXT records do not satisfy the challenge.
- DNS names are checked using label boundaries; look-alike suffixes do not match.
- Timeouts and DNS lookup failures cannot produce `DOMAIN_VERIFIED`.
- No mock DNS or injected success response was used for the live test.
- Challenge expiration is not implemented. Removing or rotating the TXT record is the current revocation mechanism.

No production-code defects were found during positive verification.

## Regression Tests

Existing coverage includes:

- `tests/unit/challenge.test.ts` — token generation, record name, value format, exact comparison, prefix normalization.
- `tests/unit/dns-verify.test.ts` — matching records, multiple records, missing records, mismatch, timeout, SERVFAIL, per-run caching.
- `tests/unit/domain.test.ts` — domain parsing, label-boundary matching, look-alike rejection.
- `tests/security/scenarios.test.ts` — missing/mismatched DNS records, timeout fail-closed behavior, look-alike and subdomain policy checks.

The B-04 policy was validated with:

```text
commit-trust policy validate security/psa-003-b04-policy.yml
```

Result: valid, enforce mode, DNS proof required for `b04-test.posture.technology`.

## Remaining Limitations

- Negative live DNS tests have not yet been executed.
- The dedicated TXT record remains published for the negative scenarios.
- Live resolver timeout behavior may require a controlled network or resolver condition; it must not be simulated with a fake success response.
- Challenge expiration is not supported.
- This report does not declare production readiness or create a release tag.
