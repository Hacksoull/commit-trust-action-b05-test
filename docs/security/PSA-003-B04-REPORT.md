# PSA-003 / B-04 — Live DNS Domain Ownership Validation

## Scope

This report records live DNS ownership verification for Commit Trust using a dedicated Cloudflare-managed TXT record under `posture.technology`.

Completed:

- Positive live DNS verification.
- Wrong expected challenge rejection.
- Missing TXT record rejection.
- Multiple TXT records with exact-match success.
- Injected-resolver failure classification.

Not executed:

- Removal of the published TXT records.
- A live public-DNS timeout condition.
- A live look-alike-domain DNS test.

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
| Additional test value | `unrelated-b04=test` |
| Proxy status | DNS only; TXT records are not proxied |

The actual valid challenge token is intentionally omitted from this report. The digest above is the value recorded by Commit Trust from the protected policy.

## Public Resolver Evidence

The record was queried through public resolvers and directly against an authoritative Cloudflare nameserver.

Positive test, before the additional value was added:

```text
Resolver 1.1.1.1:
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"

Resolver 8.8.8.8:
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"

Authoritative Cloudflare nameserver courtney.ns.cloudflare.com:
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"
```

Multiple-record test, after the additional value was added:

```text
Resolver 1.1.1.1:
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"
_commit-trust.b04-test.posture.technology. 60 IN TXT "unrelated-b04=test"

Resolver 8.8.8.8:
_commit-trust.b04-test.posture.technology. 60 IN TXT "unrelated-b04=test"
_commit-trust.b04-test.posture.technology. 60 IN TXT "commit-trust-verification=[REDACTED]"
```

Both public resolvers returned both TXT values with TTL 60. No CNAME was used.

## Scenario 1 — Wrong Expected Challenge

- Scenario identifier: B-04-N1
- Test hostname: `b04-test.posture.technology`
- Execution type: GitHub-hosted live DNS
- DNS record: existing valid TXT value, unchanged
- Test policy: `security/psa-003-b04-wrong-policy.yml` with a deliberately different expected token
- Expected classification: `DNS_RECORD_MISMATCH`
- Actual classification: `DNS_RECORD_MISMATCH`
- Result: Pass
- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46626559438

Sanitized Action output:

```text
::info::Commit Trust result {"result":"failed","commits":1,"failedCommits":1,"requiredFailures":1,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b04-wrong/commit-trust-report.json"}
```

Sanitized validation output:

```json
{"result":"failed","enforcement":"enforce","engines":{"executed":["domain"],"delegated":["signature","identity","membership"]},"domains":[{"domain":"b04-test.posture.technology","status":"DNS_RECORD_MISMATCH","recordName":"_commit-trust.b04-test.posture.technology","recordPresent":true,"source":"dns","observedCount":1}],"errors":[]}
```

The resolver found the published record, and the exact challenge comparison rejected the different expected value. No substring or partial match was accepted.

Additional confirmation after the second TXT value was added:

- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46630186803
- Actual classification: `DNS_RECORD_MISMATCH`
- Observed TXT values: `2`
- Result: Pass

```json
{"result":"failed","enforcement":"enforce","engines":{"executed":["domain"],"delegated":["signature","identity","membership"]},"domains":[{"domain":"b04-test.posture.technology","status":"DNS_RECORD_MISMATCH","recordName":"_commit-trust.b04-test.posture.technology","recordPresent":true,"source":"dns","observedCount":2}],"errors":[]}
```

This also confirms that the unrelated TXT value did not satisfy a different expected challenge.

## Scenario 2 — Missing DNS Record

- Scenario identifier: B-04-N2
- Test hostname: `missing.b04-test.posture.technology`
- TXT name: `_commit-trust.missing.b04-test.posture.technology`
- Execution type: GitHub-hosted live DNS
- DNS state: no `_commit-trust` TXT record at the dedicated hostname
- Expected classification: `DNS_RECORD_MISSING`
- Actual classification: `DNS_RECORD_MISSING`
- Result: Pass
- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46626608576

Sanitized Action output:

```text
::info::Commit Trust result {"result":"failed","commits":1,"failedCommits":1,"requiredFailures":1,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b04-missing/commit-trust-report.json"}
```

Sanitized validation output:

```json
{"result":"failed","enforcement":"enforce","engines":{"executed":["domain"],"delegated":["signature","identity","membership"]},"domains":[{"domain":"missing.b04-test.posture.technology","status":"DNS_RECORD_MISSING","recordName":"_commit-trust.missing.b04-test.posture.technology","recordPresent":false,"source":"dns","observedCount":0}],"errors":[]}
```

The missing record did not produce ownership verification success.

## Scenario 3 — Multiple TXT Records

- Scenario identifier: B-04-N3
- Test hostname: `b04-test.posture.technology`
- TXT name: `_commit-trust.b04-test.posture.technology`
- Execution type: GitHub-hosted live DNS
- DNS state: valid challenge plus unrelated value `unrelated-b04=test`
- Expected classification: `DOMAIN_VERIFIED`
- Actual classification: `DOMAIN_VERIFIED`
- Observed TXT values: `2`
- Expected-value digest: `58348d85c4e09ce3`
- Result: Pass
- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46629945922

Sanitized Action output:

```text
::info::Commit Trust result {"result":"passed","commits":1,"failedCommits":0,"requiredFailures":0,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b04-multiple/commit-trust-report.json"}
```

Sanitized validation output:

```json
{"result":"passed","enforcement":"enforce","engines":{"executed":["domain"],"delegated":["signature","identity","membership"]},"domains":[{"domain":"b04-test.posture.technology","status":"DOMAIN_VERIFIED","recordName":"_commit-trust.b04-test.posture.technology","recordPresent":true,"source":"dns","expectedValueDigest":"58348d85c4e09ce3","observedCount":2}],"errors":[]}
```

The unrelated TXT value did not cause failure and did not independently satisfy verification. Verification succeeded only because the exact valid challenge was present. The exact-match behavior is also covered by `challengeEquals` unit tests and the invalid-challenge live run above.

## Scenario 4 — Injected Resolver Failures

- Scenario identifier: B-04-N4
- Execution type: injected-resolver test
- Test location: `tests/unit/dns-verify.test.ts`
- DNS mock/fault injection: yes; explicitly not live public DNS

| Injected code | Expected classification | Actual result |
|---|---|---|
| `ETIMEOUT` | `VERIFICATION_UNAVAILABLE` | Pass |
| `EAI_AGAIN` | `VERIFICATION_UNAVAILABLE` | Pass |
| `ESERVFAIL` | `DNS_LOOKUP_FAILED` | Pass |
| `EBADRESP` | `DNS_LOOKUP_FAILED` | Pass |
| `ENODATA` | `DNS_RECORD_MISSING` | Pass |
| `ENOTFOUND` | `DNS_RECORD_MISSING` | Pass |
| `ENOTEMPTY` | `DNS_RECORD_MISSING` | Pass |

The test also asserts that every case leaves `recordPresent: false` and never produces `DOMAIN_VERIFIED`.

## Positive Verification

- Workflow: `.github/workflows/psa-003-b04-domain-positive.yml`
- Trigger: `workflow_dispatch`
- Runner: GitHub-hosted `ubuntu-latest`
- DNS implementation: real Node `dns.promises.Resolver`
- DNS mock: none
- Policy: `security/psa-003-b04-policy.yml`
- Domain under verification: `b04-test.posture.technology`
- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46625665339
- Result: `passed`
- Actual classification: `DOMAIN_VERIFIED`
- Expected-value digest: `58348d85c4e09ce3`
- Observed TXT values: `1` at the time of the positive test

```text
::info::Commit Trust result {"result":"passed","commits":1,"failedCommits":0,"requiredFailures":0,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b04-positive/commit-trust-report.json"}
```

```json
{"result":"passed","enforcement":"enforce","engines":{"executed":["domain"],"delegated":["signature","identity","membership"]},"domains":[{"domain":"b04-test.posture.technology","status":"DOMAIN_VERIFIED","recordName":"_commit-trust.b04-test.posture.technology","recordPresent":true,"source":"dns","expectedValueDigest":"58348d85c4e09ce3","observedCount":1}],"errors":[]}
```

## Scenario Matrix

| Scenario | Execution type | Expected | Actual | Result | Run |
|---|---|---|---|---|---|
| Positive ownership | GitHub-hosted live DNS | `DOMAIN_VERIFIED` | `DOMAIN_VERIFIED` | Pass | https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46625665339 |
| Wrong expected challenge | GitHub-hosted live DNS | `DNS_RECORD_MISMATCH` | `DNS_RECORD_MISMATCH` | Pass | https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46626559438 |
| Wrong challenge with two TXT values | GitHub-hosted live DNS | `DNS_RECORD_MISMATCH` | `DNS_RECORD_MISMATCH`, observed 2 | Pass | https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46630186803 |
| Missing TXT record | GitHub-hosted live DNS | `DNS_RECORD_MISSING` | `DNS_RECORD_MISSING` | Pass | https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46626608576 |
| Multiple TXT records | GitHub-hosted live DNS | `DOMAIN_VERIFIED` | `DOMAIN_VERIFIED`, observed 2 | Pass | https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46629945922 |
| Resolver fault injection | Injected-resolver test | Classified failures | All classifications matched | Pass | Local test suite |

## Expected vs Actual

| Check | Expected | Actual | Result |
|---|---|---|---|
| Correct challenge | `DOMAIN_VERIFIED` | `DOMAIN_VERIFIED` | Pass |
| Wrong expected challenge | `DNS_RECORD_MISMATCH` | `DNS_RECORD_MISMATCH` | Pass |
| Missing TXT record | `DNS_RECORD_MISSING` | `DNS_RECORD_MISSING` | Pass |
| Multiple TXT values | Exact valid value succeeds | `DOMAIN_VERIFIED`, two values observed | Pass |
| Unrelated value as authorization | Cannot independently satisfy | Exact-match tests and wrong-challenge run reject it | Pass |
| Injected DNS failures | Fail closed with expected classification | All 7 codes classified correctly | Pass |

## DNS Propagation Observations

- The positive record was visible through Cloudflare `1.1.1.1`, Google `8.8.8.8`, and directly through an authoritative Cloudflare nameserver before the positive run.
- TTL was `60` seconds.
- No propagation delay was observed for the positive record.
- After the operator added `unrelated-b04=test`, both values were visible from `1.1.1.1` and `8.8.8.8` with TTL 60.
- The multiple-record run saw both values (`observedCount: 2`).

## Security Findings

- TXT values are compared exactly, not by substring.
- Unrelated TXT records do not satisfy the challenge.
- Multiple TXT records are processed correctly.
- DNS names are checked using label boundaries; look-alike suffixes do not match.
- Timeouts and DNS lookup failures cannot produce `DOMAIN_VERIFIED`.
- No mock DNS or injected success response was used for the live tests.
- Challenge expiration is not implemented. Removing or rotating the TXT record is the current revocation mechanism.
- The live timeout path was not forced through public DNS; timeout classification was covered with injected resolver faults only.

No production-code defects were found.

## Regression Tests

Added coverage in `tests/unit/dns-verify.test.ts`:

- `classifies injected resolver failures without false success`
- Covers `ETIMEOUT`, `EAI_AGAIN`, `ESERVFAIL`, `EBADRESP`, `ENODATA`, `ENOTFOUND`, `ENOTEMPTY`
- Asserts expected classifications, `recordPresent: false`, and no `DOMAIN_VERIFIED`

Existing coverage also includes:

- `tests/unit/challenge.test.ts` — token generation, record name, value format, exact comparison, prefix normalization.
- `tests/unit/dns-verify.test.ts` — matching records, multiple records, missing records, mismatch, timeout, SERVFAIL, per-run caching.
- `tests/unit/domain.test.ts` — domain parsing, label-boundary matching, look-alike rejection.
- `tests/security/scenarios.test.ts` — missing/mismatched DNS records, timeout fail-closed behavior, look-alike and subdomain policy checks.

## Local Validation

Completed:

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm test` — 133 tests passed
- `npm run test:cli` — 5 tests passed
- `npm run validate:examples` — 2 example policies valid
- `npm run build` — bundle verified, `dist` unchanged
- `npm run audit:runtime` — 0 vulnerabilities

## PSA-003 Blocker Register

See also [`PSA-003-BLOCKER-REGISTER.md`](PSA-003-BLOCKER-REGISTER.md).

| ID | Item | Status | Evidence / note |
|---|---|---|---|
| PSA3-B02 | Live GitHub App authentication | Closed | Run 46542320992 |
| PSA3-B03 | Active, pending, and non-member membership states | Closed | Runs 46542320992, 46619344228, 46620188749 |
| PSA3-B04-POS | Positive live DNS ownership | Closed | Run 46625665339 |
| PSA3-B04-N1 | Wrong expected challenge | Closed | Run 46626559438 |
| PSA3-B04-N2 | Missing TXT record | Closed | Run 46626608576 |
| PSA3-B04-N3 | Multiple TXT records exact match | Closed | Run 46629945922 |
| PSA3-B04-N4 | Injected resolver failure classification | Closed | Local test suite |
| PSA3-B04-CLEANUP | Remove B-04 test TXT records | Open | Both values intentionally retained for this test sequence |
| PSA3-B04-REMOVAL | Live removed-record rejection | Deferred limitation | Not executed because the records must remain published |
| PSA3-B04-TIMEOUT | Live public-DNS timeout | Deferred limitation | Nondeterministic without controlled resolver/network; injected tests cover classification |
| PSA3-B04-LOOKALIKE | Live look-alike-domain DNS test | Deferred limitation | Unit/security coverage exists; no live look-alike zone was used |
| PSA3-B04-EXPIRY | Challenge expiration | Open limitation | Not supported by the current policy schema or verifier |

## Remaining Limitations

- Both B-04 TXT values remain published; cleanup is still required.
- Live removal/rejection was not executed because the records must remain for the current test sequence.
- Live public-DNS timeout behavior was not forced; timeout classification is from injected resolver tests, not public DNS.
- No live look-alike-domain DNS test was run; unit/security tests cover domain-boundary rejection.
- Challenge expiration is not supported.
- This report does not declare production readiness or create a release tag.
