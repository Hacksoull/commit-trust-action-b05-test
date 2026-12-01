# PSA-003 / B-03 — Live Organization Membership Validation

## Scope

This report records real GitHub-hosted validation of Commit Trust organization membership enforcement for the three required states:

1. Active organization member → pass.
2. Pending organization invitation → reject.
3. Non-member with no pending invitation → reject.

No credentials, JWTs, installation tokens, private keys, or invitation tokens are included in this report.

## Test Identities

| Identity | Role in this validation | Organization state |
|---|---|---|
| `emanet1` | Existing active-member control from B-02 | Active member, role `admin` |
| `Hacksoull` | Controlled identity used for non-member and pending-invitation scenarios | Initially non-member; temporarily invited; invitation canceled afterward |

The same controlled commit was used for both `Hacksoull` scenarios:

- Commit: `684743c597f8df223a84eff2f598da27b31767b5`
- GitHub author/committer login: `Hacksoull`

Using one commit kept the commit identity constant while only the organization membership state changed.

## Scenario A — Active Organization Member

Existing B-02 evidence was reused; the test was not repeated unnecessarily.

- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46542320992
- Identity: `emanet1`
- Expected: membership accepted
- Actual: accepted

Sanitized API result:

```json
{"id":"membership.emanet1","status":"passed","code":"MEMBERSHIP_VERIFIED","detail":{"organization":"Posture-Cybersecurity","login":"emanet1","state":"active","role":"admin"}}
```

Authorization decision: **PASS**. The identity was treated as an active organization member.

## Scenario B — Pending Organization Invitation

A temporary invitation was created for `Hacksoull` with the `Member` role. Commit Trust was then run against the same controlled commit.

- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46620188749
- Identity: `Hacksoull`
- Expected: reject as pending, not active membership
- Actual: rejected with `MEMBERSHIP_PENDING`

Sanitized API result:

```json
{"id":"membership.hacksoull","status":"failed","code":"MEMBERSHIP_PENDING","detail":{"organization":"Posture-Cybersecurity","login":"Hacksoull","state":"pending","role":"member"}}
```

Sanitized action output:

```text
::info::Commit Trust result {"result":"failed","commits":1,"failedCommits":1,"requiredFailures":1,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b03/commit-trust-report.json"}
```

Validation step output:

```json
{"result":"failed","enforcement":"enforce","engines":{"executed":["identity","membership"],"delegated":["signature","domain"]},"membership":[{"id":"membership.hacksoull","status":"failed","code":"MEMBERSHIP_PENDING","detail":{"organization":"Posture-Cybersecurity","login":"Hacksoull","state":"pending","role":"member"}}],"errors":[]}
```

Authorization decision: **REJECT**. A pending invitation was not treated as active membership.

After the run, the invitation was canceled. The organization invitation list showed `0 invitations` and `No matching invitations.`

## Scenario C — Non-Member

Before creating the invitation, Commit Trust was run against the same controlled commit.

- Workflow run: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46619344228
- Identity: `Hacksoull`
- Expected: reject because there is no active membership and no pending invitation
- Actual: rejected with `NOT_A_MEMBER`

Sanitized API result:

```json
{"id":"membership.hacksoull","status":"failed","code":"NOT_A_MEMBER","detail":{"organization":"Posture-Cybersecurity","login":"Hacksoull","state":"absent","role":null}}
```

Sanitized action output:

```text
::info::Commit Trust result {"result":"failed","commits":1,"failedCommits":1,"requiredFailures":1,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b03/commit-trust-report.json"}
```

Validation step output:

```json
{"result":"failed","enforcement":"enforce","engines":{"executed":["identity","membership"],"delegated":["signature","domain"]},"membership":[{"id":"membership.hacksoull","status":"failed","code":"NOT_A_MEMBER","detail":{"organization":"Posture-Cybersecurity","login":"Hacksoull","state":"absent","role":null}}],"errors":[]}
```

Authorization decision: **REJECT**. No active membership was found, and no fuzzy matching or fallback authorization produced a pass.

## Expected vs Actual

| Scenario | Identity | Expected | Actual | Decision |
|---|---|---|---|---|
| Active member | `emanet1` | Accept | `MEMBERSHIP_VERIFIED`, state `active`, role `admin` | PASS |
| Pending invitation | `Hacksoull` | Reject | `MEMBERSHIP_PENDING`, state `pending`, role `member` | REJECT |
| Non-member | `Hacksoull` | Reject | `NOT_A_MEMBER`, state `absent`, role `null` | REJECT |

## Workflow Design and Security Controls

Dedicated workflow:

- `.github/workflows/psa-003-b03-membership-states.yml`
- Trigger: `workflow_dispatch`
- Permissions: `contents: read`
- Uses the existing organization-owned GitHub App and repository secrets
- Does not expose credentials, JWTs, or installation tokens
- Does not grant additional App permissions
- Does not modify production authorization logic
- Does not remove or alter existing organization members
- Uses one temporary controlled invitation, canceled after testing
- Keeps the validation separate from normal CI

Policy used:

- `security/psa-003-b03-policy.yml`
- Membership required for `Posture-Cybersecurity`
- Author identity verification enabled
- Signature and domain engines delegated/not required for this membership-focused validation

## Defects Discovered

No membership-enforcement defects were discovered.

The pending and non-member states both failed closed with distinct, accurate result codes. Pending state was not conflated with active membership, and a missing membership did not trigger fallback authorization.

## Regression Tests

Existing regression coverage already exercises these states:

- `tests/security/scenarios.test.ts`
  - `E/F: a non-member fails membership even with a verified signature and domain`
  - `F: an active member passes`
  - `G: a pending invitation is not active membership`
  - `K: missing App credentials produce a clear unavailable result and fail closed`
  - `T: revoked or invalid App credentials never produce silent success`
- `tests/unit/membership.test.ts`
  - Active member verification
  - Pending invitation rejection
  - 404 non-member handling
  - Team membership handling
  - Missing credentials and permission failures
  - Per-run membership cache behaviour
  - Missing organization configuration

Validation performed locally without production-code changes:

- `npm run typecheck` — passed
- `npm run lint` — passed
- `npm test` — 132 tests passed
- `npm run test:cli` — 5 tests passed
- `npm run validate:examples` — 2 example policies valid
- `npm run build` — bundle verified, `dist` unchanged
- `npm run audit:runtime` — 0 vulnerabilities

## Remaining Limitations

- The pending-invitation test required a temporary invitation to the controlled `Hacksoull` account; it was canceled after validation.
- This validation covers organization membership state only. It does not validate every possible GitHub App permission or repository installation scope.
- Signature and domain engines were delegated for this membership-focused run and are covered separately.
- This report does not declare production readiness or create a release tag.
