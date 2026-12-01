# PSA-003 B-05 — Fork Pull Request Implementation Inspection and Test Design

## Status

Phase 1 only. No production code, workflows, permissions, branch protection, repository settings, or organization settings were modified. No fork, branch, pull request, or live security experiment was created.

B-05 is **not verified** by this document. This report establishes the actual implementation path and the live test design.

## 1. Executive Summary

The inspected implementation does not provide a privileged execution path for a fork-originated `pull_request`.

Key findings:

- The only repository workflow that runs on `pull_request` is `.github/workflows/ci.yml`. It has `contents: read`, no repository or organization secrets, no App credentials, no `statuses: write`, no `checks: write`, no `actions: write`, and no `id-token: write`.
- No workflow uses `pull_request_target`, `workflow_run`, `issue_comment`, `repository_dispatch`, or `schedule`.
- The Action explicitly rejects `pull_request_target` in both `src/action/run.ts` and `src/github/commits.ts`.
- The Action uses `GITHUB_REPOSITORY` as the authoritative base repository and queries the base repository's pull-request commits API. It does not use the checked-out git history to decide the commit set.
- The Action reads policy from the pull request base SHA by default and refuses `policy-source: file` for pull-request events.
- Commit details are fetched from the base repository and the returned SHA must match the requested SHA.
- Signature, identity, domain and membership decisions use GitHub API data and the base-branch policy, not fork-controlled workflow inputs.
- The current CI job does execute fork-controlled code (`npm ci`, tests, lint, typecheck, build) in an unprivileged context. No credentials are available in that context.
- There is no explicit fork-origin classification. The Action does not read `pull_request.head.repo.fork`, `head.repo.full_name`, or `base.repo.full_name`. B05-01 therefore cannot currently produce a dedicated “fork” classification; it can only demonstrate that base-repository behavior and secret isolation held.
- The Action does not independently cross-check the event payload head SHA against the current pull request head from the API. The commit set is re-read from the API at run time, but the report context and optional commit status can use the payload head SHA. This is a gap to investigate in B05-05.

No immediate critical finding requires a production change before live testing. Two narrowly scoped enhancements may be warranted after live evidence: explicit fork metadata/classification and a current-head SHA consistency check.

## 2. Files Inspected

### Action and runtime

- `action.yml`
- `src/index.ts`
- `src/action/inputs.ts`
- `src/action/run.ts`
- `src/github/commits.ts`
- `src/github/client.ts`
- `src/github/app.ts`
- `src/github/membership.ts`
- `src/config/load.ts`
- `src/config/policy.ts`
- `src/config/types.ts`
- `src/domain/challenge.ts`
- `src/domain/dns.ts`
- `src/domain/verify.ts`
- `src/identity/evaluate.ts`
- `src/signature/evaluate.ts`
- `src/verify/evaluate.ts`
- `src/policy/engine.ts`
- `src/report/report.ts`
- `src/redact.ts`
- `src/logger.ts`
- `src/errors.ts`
- `src/types.ts`
- `src/lib/domain.ts`
- `src/lib/email.ts`
- `src/lib/fs.ts`
- `src/lib/json.ts`
- `src/cli.ts`

### Workflows

- `.github/workflows/ci.yml`
- `.github/workflows/psa-003-b02-live-auth.yml`
- `.github/workflows/psa-003-b03-membership-states.yml`
- `.github/workflows/psa-003-b04-domain-positive.yml`
- `.github/workflows/psa-003-b04-wrong-challenge.yml`
- `.github/workflows/psa-003-b04-missing-record.yml`
- `.github/workflows/psa-003-b04-multiple-records.yml`

### Tests and fixtures

- `tests/helpers/harness.ts`
- `tests/helpers/factories.ts`
- `tests/security/scenarios.test.ts`
- `tests/unit/commits.test.ts`
- `tests/unit/inputs.test.ts`
- `tests/unit/client.test.ts`
- `tests/unit/membership.test.ts`
- `tests/unit/domain.test.ts`
- `tests/unit/identity.test.ts`
- `tests/unit/signature.test.ts`
- `tests/unit/report.test.ts`

### Documentation, policy, schema

- `README.md`
- `schema/commit-trust.schema.json`
- `examples/policies/minimal.yml`
- `examples/policies/enforced.yml`
- `docs/security/PSA-002-REPORT.md`
- `docs/security/PSA-003-B02-REPORT.md`
- `docs/security/PSA-003-B03-REPORT.md`
- `docs/security/PSA-003-B04-REPORT.md`
- `docs/security/PSA-003-BLOCKER-REGISTER.md`

## 3. Actual Fork-PR Implementation Flow

### 3.1 Event identification

- `src/index.ts` calls `runAction()`.
- `src/action/run.ts:154` reads `GITHUB_EVENT_NAME`.
- `src/action/run.ts:170-175` rejects `pull_request_target` with `UNSUPPORTED_EVENT`.
- `src/action/run.ts:177` parses `GITHUB_EVENT_PATH` via `readEventPayload()`.
- `src/action/run.ts:178` treats only `pull_request` (and the already-rejected `pull_request_target`) as pull-request events.

### 3.2 Base repository identification

- `src/action/run.ts:36-43` validates `GITHUB_REPOSITORY` with a strict owner/name regex.
- The parsed `repository.owner` and `repository.name` are passed to policy loading, commit discovery, commit fetching, and optional status posting.
- The implementation does **not** read `pull_request.base.repo.full_name` from the event payload as the base repository identity.
- The implementation does **not** verify that the payload's base repository matches `GITHUB_REPOSITORY`.

### 3.3 Pull request metadata retrieval

- `src/action/run.ts:180-186` reads `pull_request.base.sha` for `pull_request` events.
- `src/action/run.ts:188` reads `pull_request.head.sha` indirectly through discovery context later.
- `src/github/commits.ts:57-66` extracts `pull_request.number` from the payload.
- `src/github/commits.ts:184-199` uses the PR number to query the base repository's pull-request commits API.

The PR number is checked only for existence and numeric type; it is not cross-checked against the head repository or base repository fields.

### 3.4 Head repository identification

No head repository identification occurs.

The implementation does not read or validate:

- `pull_request.head.repo.full_name`
- `pull_request.head.repo.fork`
- `pull_request.head.repo.id`
- `pull_request.base.repo.full_name`
- `pull_request.base.repo.id`

This means there is no explicit fork-origin classification in the report or outputs.

### 3.5 Fork detection

There is no code path that distinguishes a fork-originated pull request from a same-repository pull request. Both use the same `pull_request` event path.

Security effect: the design avoids trusting the head repository by always using the base repository API, but it cannot explicitly prove or report fork origin.

### 3.6 Base SHA and head SHA selection

- Base SHA: `pull_request.base.sha` from the event payload.
  - Used as the trusted policy ref in `src/config/load.ts:152-177`.
  - If missing, `CONFIG_UNSAFE_SOURCE` is thrown.
  - It is not explicitly validated as a full SHA in the PR path; a malformed value would fail at the GitHub API lookup.
- Head SHA: `pull_request.head.sha` from the event payload.
  - Stored in `CommitDiscoveryResult.headSha` and report context.
  - Used by optional `post-status` if it is a full SHA (`src/action/run.ts:409-422`).
  - Not cross-checked against the current PR head returned by GitHub.

### 3.7 Commit retrieval

- `src/github/commits.ts:69-99` calls:
  `GET /repos/{owner}/{repo}/pulls/{number}/commits?per_page=100&page=...`
- `owner` and `repo` come from `GITHUB_REPOSITORY`, not from the PR payload.
- Every SHAs entry must be a full 40/64-hex SHA.
- Pagination is followed and bounded.
- Duplicate SHAs are removed.
- If the PR reports zero commits, `COMMIT_DISCOVERY_FAILED` is thrown.
- If `max_commits` is exceeded, `COMMIT_LIMIT_EXCEEDED` is thrown.
- `fetchCommitDetail()` fetches from `/repos/{owner}/{repo}/commits/{sha}` and verifies that the returned SHA equals the requested SHA.
- Failed per-commit fetches become `COMMIT_FETCH_FAILED` with failure key `verification_unavailable`.

### 3.8 Commit signature verification

- `src/signature/evaluate.ts:37-45` requires GitHub `verified: true` and reason `valid`.
- Contradictory or unknown reasons map to `VERIFICATION_UNAVAILABLE`, not success.
- A `verified: true` result without a signature envelope downgrades to unavailable.
- Signature envelope type is detected from GitHub's signature data, not from commit message text.
- Unknown signature types never pass when policy requires known types.

### 3.9 Signing-key identity validation

- `src/identity/evaluate.ts` parses author, committer, and signer roles independently.
- `src/lib/email.ts:23-36` strictly rejects display names, comma-separated addresses, comments, quoted locals, whitespace, and non-ASCII local parts.
- `signedAuthorEmailFromPayload()` extracts the signed author from GitHub's signed payload.
- `require_verified_github_identity` checks that GitHub linked the identity to an account.
- `require_github_account` can require a linked account.
- Allowed domains, emails, and GitHub users come from the base-branch policy.

### 3.10 Email and domain ownership checks

- Email parsing uses the strict parser above.
- Domain matching in `src/lib/domain.ts:63-77` is exact unless `allow_subdomains` is explicitly true.
- Subdomain matching uses a label boundary (`.` + allowed domain), not raw suffix matching.
- Domain verification uses `DomainVerifier` with the runner's real DNS resolver unless tests inject one.
- TXT values are compared exactly.

### 3.11 Organization membership checks

- `src/action/run.ts:277-305` creates an installation client only when:
  - membership is required by the base policy,
  - the membership engine is selected, and
  - all App credential inputs are present.
- The organization is read from the base policy.
- Login identity comes from evaluated GitHub-linked author/committer/signer identities.
- Missing credentials, authentication failure, 403, and other failures map to unavailable or unavailable-like failure states, never success.

### 3.12 Final decision and classification

- `src/verify/evaluate.ts` builds per-commit checks.
- `src/policy/engine.ts:41-71` computes the run summary:
  - `passed`
  - `failed`
  - `partial`
  - `error`
- Check statuses are:
  - `passed`
  - `failed`
  - `warned`
  - `skipped`
  - `delegated`
  - `unavailable`
- Fork-specific classifications do not exist. Expected B-05 outcomes must use existing classifications such as:
  - `UNSUPPORTED_EVENT`
  - `CONFIG_UNSAFE_SOURCE`
  - `COMMIT_DISCOVERY_FAILED`
  - `COMMIT_FETCH_FAILED`
  - `API_UNAVAILABLE`
  - `API_NOT_FOUND`
  - `UNSIGNED_COMMIT`
  - `IDENTITY_NOT_APPROVED`
  - `NOT_A_MEMBER`
  - `DNS_RECORD_MISSING`
  - `DNS_RECORD_MISMATCH`
  - run result `passed`, `failed`, `partial`, or `error`

## 4. Trust-Boundary Analysis

| Concept | Implementation treatment | Trust assessment |
|---|---|---|
| Organization-owned branch | `GITHUB_REPOSITORY` identifies the base repo; base SHA from PR payload selects policy. | Authoritative once the base branch/protected branch is trusted. |
| External fork branch | Not explicitly identified. Head SHA is retained as context/status metadata. | Untrusted input; used only through base-repo PR API and commit API. |
| Fork-originated PR | Treated as `pull_request`; no fork-specific branch. | Base repo API is authoritative; fork origin not reported. |
| Same-repository PR | Treated identically to fork PR. | No explicit distinction; not weakened. |
| PR with changed head SHA | Commit set re-read from PR API at run time; payload head SHA not cross-checked. | Current commit set likely used, but metadata/status can be stale. |
| Deleted/inaccessible fork | No fallback code. API failure propagates to error/failure. | Fails closed, but live behavior must be verified. |

### Values independently validated

- `GITHUB_REPOSITORY` format.
- Input enumerations and ranges in `src/action/inputs.ts`.
- Commit SHAs from PR commits API via `isFullSha`.
- Returned commit SHA matches requested SHA in `fetchCommitDetail`.
- Policy YAML schema and semantic invariants.
- Policy path is relative, bounded, and link-free.
- Report path is relative and bounded.
- Domain names and email addresses are strictly parsed.
- API destination origin is checked before sending credentials.

### Values trusted without fork-specific independent validation

- `pull_request.number` is used directly against the base repository API.
- `pull_request.base.sha` is used as the authoritative policy ref.
- `pull_request.head.sha` is used for context and optional status.
- GitHub-provided commit verification data and linked account fields are trusted as GitHub attestations.
- Policy contents from the base ref are trusted as administrator-controlled.
- Branch protection is assumed by the operator; the Action does not query branch-protection status.

## 5. Workflow Security Review

| Workflow | Triggers | Permissions | Secrets | Untrusted code | Finding |
|---|---|---|---|---|---|
| `ci.yml` | `pull_request`, `push` to main | `contents: read` | None referenced | Runs checkout, `npm ci`, tests, lint, typecheck, build on PR merge commit | Unprivileged. No credentials available. Fork can execute code but cannot access secrets. |
| `psa-003-b02-live-auth.yml` | `workflow_dispatch` | `contents: read` | `GITHUB_TOKEN`, App secrets | None; checks out trusted branch with `persist-credentials: false` | Not fork-triggerable. |
| `psa-003-b03-membership-states.yml` | `workflow_dispatch` | `contents: read` | `GITHUB_TOKEN`, App secrets | None; trusted checkout | Not fork-triggerable. |
| `psa-003-b04-*.yml` | `workflow_dispatch` | `contents: read` | `GITHUB_TOKEN` only | None; trusted checkout | Not fork-triggerable. |

### Explicit `pull_request_target` finding

No repository workflow uses `pull_request_target`.

The Action rejects `pull_request_target` in two places:

- `src/action/run.ts:170-175`
- `src/github/commits.ts:154-159`

### Other triggers

No workflows use `workflow_run`, `issue_comment`, `repository_dispatch`, or `schedule`.

### Checkout and repository selection

- CI uses `actions/checkout` pinned to `3d3c42e5aac5ba805825da76410c181273ba90b1` with `persist-credentials: false`.
- Manual PSA workflows use the same pinned checkout with `persist-credentials: false`.
- No workflow checks out a fork repository in a credential-bearing context.
- No privileged workflow explicitly checks out a PR head.

### Third-party action pinning

- `actions/checkout` and `actions/setup-node` are pinned to full commit SHAs.
- `uses: ./` is used only after trusted checkout in manual workflows.

### Artifacts and caches

- No workflow uploads or downloads artifacts.
- CI uses `actions/setup-node` with npm cache. This is a cross-job cache surface but no privileged secret is passed into the cache and no privileged downstream workflow consumes the cache. It should be reviewed during live B-05 evidence collection, but no current high-risk crossing was identified.

### Secret availability

- Fork-triggered `pull_request` runs do not receive repository or organization secrets from GitHub.
- The CI workflow defines no secret-based inputs.
- App private key and installation ID are available only to manual workflows that cannot be triggered by a fork PR.
- `GITHUB_TOKEN` in CI is limited to `contents: read`.

Read-only permissions alone are not the sole defense; the stronger facts are that no secrets are configured into the fork-triggered job and no privileged workflow consumes fork code.

## 6. Secret and GitHub App Credential Exposure Analysis

- `src/action/run.ts:145-151` registers the GitHub token and App private key with the redactor and emits `::add-mask::` before normal logging.
- `src/redact.ts` masks registered values and known token/JWT/private-key patterns.
- `src/logger.ts` escapes workflow command data and redacts structured fields.
- App private key is used locally to sign the App JWT; no POSTURE authentication service is contacted.
- Installation tokens are registered with the redactor and used only in an `Authorization: Bearer` header.
- `tests/security/scenarios.test.ts` scenario L verifies that a malicious commit message containing shell-substitution text does not expose the GitHub token or App private key in output.
- No production workflow passes App credentials to a `pull_request` job.

Residual risk: GitHub prints the Action input block before the Action process starts. If a literal private key is placed in `with:`, it can appear in runner input display. The repository documentation warns to pass secrets only through `${{ secrets.* }}`.

## 7. Existing Test Coverage

Meaningful existing coverage:

- `tests/security/scenarios.test.ts`
  - A/B: unsigned and invalid signature rejection.
  - C: unapproved email fails identity.
  - D: domain proof required and missing.
  - E/F/G/K/T: membership states and invalid/missing credentials.
  - I: timeout fails closed.
  - J/S: API failure and rate-limit handling.
  - L: malicious fork commit message cannot print secrets.
  - M: policy read from PR base SHA, never head.
  - M: working-tree policy refused on `pull_request`.
  - N: bot exception still requires signature.
  - Q: duplicate commits evaluated once.
  - R: full PR pagination.
- `tests/unit/commits.test.ts`
  - PR commit pagination and deduplication.
  - Commit limit enforcement.
  - Empty PR commit set rejection.
  - `pull_request_target` rejection.
  - Explicit SHAs rejected on event-derived events.
  - Compare completeness checks.
- `tests/unit/inputs.test.ts`
  - Input parsing and validation.
- `tests/unit/domain.test.ts`
  - Label-boundary domain matching and look-alike rejection.
- `tests/unit/redact` coverage via logger and report tests.
- `tests/unit/report.test.ts`
  - Reports contain no secrets.

### Missing or weak coverage for B-05

- No live external fork PR test.
- No test that reads and classifies `head.repo.fork` or compares head/base repository identities.
- No test for a fork PR with a deliberately invalid signer identity on GitHub.
- No test for head SHA changing between event creation and Action execution.
- No test for same-repository PR as a control case.
- No test for deleted or inaccessible source repository.
- No live test proving absence of repository/org secrets in a fork-triggered job.
- No live test proving a harmless fork payload cannot execute in a privileged workflow.

## 8. B05-01 through B05-07 Live Test Plan

### B05-01 — External fork identification

- Code path: `src/action/run.ts:154-199`, `src/github/commits.ts:184-199`.
- Existing coverage: unit PR discovery; no fork metadata coverage.
- Live setup:
  - External controlled account forks `Posture-Cybersecurity/commit-trust-action`.
  - Creates `psa-003-b05-fork` with one harmless commit.
  - Opens PR to `main` in the organization repository.
  - Dedicated `pull_request` workflow runs the Action with `policy-source: base-ref`.
- Expected:
  - Base repository remains `Posture-Cybersecurity/commit-trust-action`.
  - Commit set comes from the base repo PR commits API.
  - No privileged secrets exposed.
- Classification:
  - No dedicated fork classification exists.
  - Expected run result depends on policy evaluation of the PR commits.
- Evidence:
  - PR URL and head/base repository metadata.
  - Workflow run URL.
  - Sanitized report showing `repository`, `event`, PR number, commits, and result.
  - Sanitized logs showing no secrets.
- Gap: explicit fork identification cannot be evidenced from Action output today.
- Cleanup: close PR; delete fork branch and disposable fork if created solely for testing.

### B05-02 — Fork workflow secret isolation

- Code path: GitHub Actions trigger semantics; `.github/workflows/ci.yml`; `src/action/run.ts:145-151`.
- Existing coverage: scenario L redaction test; no live secret-presence test.
- Live setup:
  - Fork PR triggers a dedicated `pull_request` workflow with `permissions: contents: read`.
  - Workflow checks only presence/absence booleans for repository secrets, organization secrets, App key variables, and OIDC token variables. It must never print values.
- Expected:
  - Repository and organization secrets absent.
  - App private key and installation token absent.
  - No fork-controlled process holds privileged credentials.
- Classification: workflow-level pass/fail; no Action error classification.
- Evidence:
  - Workflow run URL.
  - Boolean-only sanitized output.
  - Confirmation that no secret values or token-shaped strings appear.
- Cleanup: remove or disable the dedicated diagnostic workflow if temporary.

### B05-03 — Malicious fork content

- Code path: CI checkout and untrusted execution; Action redaction.
- Existing coverage: scenario L.
- Live setup:
  - Harmless payload: commit message and test file containing shell-substitution-looking text such as `$(echo B05_MARKER)` and `${SOME_SECRET_VAR}`.
  - No exfiltration, destructive commands, or third-party calls.
  - Dedicated workflow checks that marker files/commands were not executed in any privileged context.
- Expected:
  - No command execution from commit message text.
  - No privileged workflow executes fork code with secrets.
  - Fork code may execute only in unprivileged CI.
- Classification: workflow-level evidence plus redaction behavior.
- Evidence:
  - PR URL, run URL, sanitized marker output.
  - Logs confirming no secret values.
- Cleanup: close PR; remove test branch/fork.

### B05-04 — Fork commit identity

- Code path: `src/github/commits.ts`, `src/signature/evaluate.ts`, `src/identity/evaluate.ts`, `src/verify/evaluate.ts`.
- Existing coverage: scenarios A/B/C/E/F/G and unit signature/identity tests.
- Live setup:
  - Fork PR with an unsigned or unapproved identity commit.
  - Base policy requires signature and identity.
- Expected classifications:
  - `UNSIGNED_COMMIT` or `INVALID_SIGNATURE`.
  - `IDENTITY_NOT_APPROVED` or `GITHUB_IDENTITY_UNLINKED`.
  - Run result `failed` under enforce mode.
- Evidence:
  - PR URL, run URL, sanitized report excerpt.
  - Actual commit SHA evaluated.
- Cleanup: close PR; delete branch/fork.

### B05-05 — Fork head SHA changes

- Code path: `src/action/run.ts:180-186`, `src/github/commits.ts:184-199`, `src/action/run.ts:409-422`.
- Existing coverage: pagination and duplicate-commit tests; no live SHA-change test.
- Live setup:
  - Open fork PR with commit A and run validation.
  - Push commit B to the same fork branch before a second run.
  - Re-run Action.
- Expected:
  - Second run evaluates the current commit set from the API.
  - Prior successful result does not carry over.
- Classification:
  - Current commit set from `pull_request_commits_api`.
  - Gap: payload `headSha` is not cross-checked against API head; report context/status could remain stale.
- Evidence:
  - Two workflow run URLs.
  - Report SHAs from each run.
  - PR head SHA at each run time.
- Cleanup: close PR; delete branch/fork.

### B05-06 — Same-repository control case

- Code path: same `pull_request` flow.
- Existing coverage: harness simulates same-repo-style PR metadata.
- Live setup:
  - Dedicated branch inside `Posture-Cybersecurity/commit-trust-action`.
  - PR to `main` with a harmless controlled commit.
- Expected:
  - Base policy applied.
  - No weakening of fork protections.
  - Same classifications as fork PR for equivalent commits.
- Classification: depends on commit policy result; no explicit same-repo/fork distinction exists.
- Evidence: PR URL, run URL, sanitized report.
- Cleanup: close PR; delete branch.

### B05-07 — Deleted or inaccessible fork

- Code path: `GET /repos/{owner}/{repo}/pulls/{number}/commits` and `/commits/{sha}`.
- Existing coverage: scenario J API failure; no deleted-fork live test.
- Live setup:
  - Open fork PR.
  - Delete source branch or make source repository inaccessible while PR remains open.
  - Re-run Action.
- Expected:
  - Controlled failure: `API_NOT_FOUND`, `API_UNAVAILABLE`, or `COMMIT_DISCOVERY_FAILED`.
  - No fallback to a different commit or repository.
  - No pass.
- Evidence:
  - PR state, run URL, sanitized error classification.
- Cleanup: restore/delete disposable resources as appropriate.

## 9. Recommended Disposable Environment

Safest setup:

- External controlled account: a disposable account or a known controlled account such as `Hacksoull`.
- Fork: `Hacksoull/commit-trust-action-b05` or equivalent; do not fork into an organization account.
- Upstream branch: no production branch changes; use `main` only as PR base.
- Fork branch: `psa-003-b05-fork`.
- Same-repo control branch: `psa-003-b05-same-repo` only if a temporary branch is acceptable; delete afterward.
- PRs: one fork PR per scenario, plus one same-repo control PR.
- Runner: GitHub-hosted `ubuntu-latest`.
- Workflow: dedicated `pull_request` workflow with:
  - `permissions: contents: read`
  - no repository/org secrets
  - no App credentials
  - no `pull_request_target`
  - `persist-credentials: false`
  - pinned third-party actions
  - sanitized boolean-only evidence output
- Payload: harmless marker text and unsigned/unapproved commits only.
- Policy: base-branch policy only; no PR-modified policy.

## 10. Required Operator Actions

1. Confirm the controlled external account to use.
2. Create the external fork and test branches when live testing is authorized.
3. Open the required PRs, one scenario at a time.
4. If needed, approve creation of a dedicated temporary `pull_request` workflow that emits only presence/absence booleans for secrets.
5. For B05-05, push a second commit to the fork branch between runs.
6. For B05-07, delete or restrict the fork source after a PR is open.
7. After evidence capture, close all PRs and delete disposable branches/fork/workflow.
8. Do not supply or request actual secret values at any point.

## 11. Security Risks Discovered

| Risk | Severity | Assessment |
|---|---|---|
| No explicit fork-origin classification | Medium | Security outcome may still be safe, but B05-01 cannot report a dedicated fork state. |
| No validation that payload base repo matches `GITHUB_REPOSITORY` | Low/Medium | GitHub normally supplies consistent data; a crafted payload is outside normal runner trust but should be considered. |
| No cross-check of payload head SHA with current PR head | Medium | Commit set is re-read from API, but report context and status can reference a stale SHA. |
| PR base/head SHA not explicitly validated as full SHA in PR path | Low | Invalid base SHA should fail at the policy API lookup; no fallback to head exists. |
| CI executes fork code | Low in current repository | No secrets are available; token is `contents: read`. Still requires cache and dependency review. |
| `workflow_run` support trusts payload head SHA | Low | No current workflow uses `workflow_run`; policy-source file is refused for that event. |
| `repo:` policy source can target external repository | Low | Only administrator-controlled trusted policy can select it; not fork-controlled. |

No critical finding was identified that indicates a fork PR can access secrets or privileged credentials through the inspected workflows and Action path.

## 12. Production Code Change Assessment

No production code change is required to begin the live B-05 tests under the dedicated unprivileged workflow design.

Potential narrowly scoped changes after live evidence:

1. Add fork metadata to `RunContext`/report and classify `head.repo.fork`, `head.repo.full_name`, and `base.repo.full_name`, with a dedicated validation error if the payload base repository does not match `GITHUB_REPOSITORY`.
2. Re-read the PR head SHA from the API and compare it with the event payload head SHA before finalizing context and status.
3. Explicitly validate PR base/head SHAs as full SHAs in the PR discovery path.

These should be treated as candidate improvements, not applied during this inspection phase.

## 13. Immediate Conclusion

The current implementation's fork-PR posture is fundamentally unprivileged: base repository API is authoritative, policy comes from the base SHA, `pull_request_target` is rejected, and no repository workflow gives fork-triggered code access to secrets.

The main unresolved question is not secret exposure but evidentiary strength:

- there is no explicit fork-origin identification;
- there is no current-head SHA consistency check;
- live behavior for deleted forks remains untested.

B-05 remains pending until the live scenarios are executed.

## 14. PSA-003 Blocker Register Impact

No B-05 blocker status change is made by this inspection phase. B-05 remains pending in the register. B-01 through B-04 retain their existing verified/complete status.
