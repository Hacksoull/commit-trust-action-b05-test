# PSA-003 / B-02 — Live GitHub App Authentication Validation

## Scope

This report records the positive authentication validation for Commit Trust using the real organization-owned GitHub App:

- App name: Commit Trust PSA Test1
- Owner: Posture-Cybersecurity
- App ID: 6000212
- Installation ID: 187661813

No credentials, JWTs, installation tokens, or private-key material are included in this report.

## Files Inspected

- `action.yml`
- `src/action/inputs.ts`
- `src/github/app.ts`
- `src/github/client.ts`
- `src/github/membership.ts`
- `src/action/run.ts`
- `src/redact.ts`
- `src/logger.ts`
- `src/config/load.ts`
- `src/config/policy.ts`
- `src/config/types.ts`
- `src/policy/engine.ts`
- `src/verify/evaluate.ts`
- `src/identity/evaluate.ts`
- `src/github/commits.ts`
- `src/report/report.ts`
- `.github/workflows/ci.yml`
- `README.md`
- `examples/policies/minimal.yml`
- `examples/policies/enforced.yml`
- `tests/unit/app-jwt.test.ts`
- `tests/unit/membership.test.ts`
- `tests/unit/client.test.ts`
- `docs/security/PSA-002-REPORT.md`

## Input-to-Secret Mapping

| GitHub secret | Workflow expression | Action input | Internal implementation |
|---|---|---|---|
| `COMMIT_TRUST_APP_ID` | `${{ secrets.COMMIT_TRUST_APP_ID }}` | `github-app-id` | `RawInputs.appId` -> `AppCredentials.appId` |
| `COMMIT_TRUST_INSTALLATION_ID` | `${{ secrets.COMMIT_TRUST_INSTALLATION_ID }}` | `github-app-installation-id` | `RawInputs.appInstallationId` -> `AppCredentials.installationId` |
| `COMMIT_TRUST_APP_PRIVATE_KEY` | `${{ secrets.COMMIT_TRUST_APP_PRIVATE_KEY }}` | `github-app-private-key` | `RawInputs.appPrivateKey` -> `AppCredentials.privateKey` |
| `GITHUB_TOKEN` | `${{ secrets.GITHUB_TOKEN }}` | `github-token` | `RawInputs.githubToken` -> `GitHubClient` token for commit, policy, and status API reads |

The secret names do not match the action input names. The workflow maps each secret to the established action input names.

## Authentication Flow

1. `runAction()` masks `INPUT_GITHUB-TOKEN`, `GITHUB_TOKEN`, and `INPUT_GITHUB-APP-PRIVATE-KEY` with GitHub's `::add-mask::` command before further processing.
2. The redactor registers the GitHub token and private key.
3. `parseInputs()` reads `github-app-id`, `github-app-installation-id`, and `github-app-private-key`.
4. `appCredentialState()` verifies that all three App credentials are present.
5. `createInstallationClient()` validates the App ID as numeric, validates the installation ID as numeric, and validates that the private key is PEM-shaped.
6. `createAppJwt()` generates an RS256 JWT with:
   - `iss` = App ID
   - `iat` = current time minus 60 seconds
   - `exp` = current time plus 540 seconds
7. The JWT is registered with the redactor.
8. The JWT is used as a bearer token for `POST /app/installations/{installation_id}/access_tokens`.
9. GitHub's acceptance of the JWT is established by successful acquisition of an installation access token.
10. The installation token is registered with the redactor.
11. A `GitHubClient` is created with the installation token.
12. `MembershipChecker` uses that client for `GET /orgs/{organization}/memberships/{login}`.
13. No POSTURE-hosted authentication service is used. All authentication traffic is to `api.github.com` or the configured GitHub API URL.

## Authentication Architecture Review

1. App ID parsing and validation: numeric, 1-12 digits.
2. Private-key loading and validation: PEM marker check, then signing attempt.
3. JWT generation: RS256 via Node `createSign('RSA-SHA256')`.
4. JWT issuer claim: GitHub App ID.
5. JWT issued-at and expiration: 60 seconds in the past to 540 seconds in the future, a 10-minute bounded window.
6. JWT signing algorithm: RS256.
7. Installation token endpoint: `/app/installations/{installation_id}/access_tokens`.
8. Installation ID handling: numeric validation and URL path use.
9. Token caching and cache-key isolation: no App JWT or installation token cache is implemented. Membership results are cached per login within one run. This is acceptable for the short-lived action execution model.
10. Token expiration and renewal: not implemented. The action obtains one installation token and uses it for the run. GitHub installation tokens are valid for approximately one hour.
11. API authorization headers: `Authorization: Bearer <token>` only in the trusted API origin.
12. Secret masking and redaction: GitHub `::add-mask::`, redactor registration, redactor pattern replacement, and redacted report output.
13. Error handling: rejected credentials are converted to `CREDENTIALS_INVALID`; 401/403/404 and timeout paths fail closed.

## Live Test Workflow

Dedicated workflow:

- `.github/workflows/psa-003-b02-live-auth.yml`
- Trigger: `workflow_dispatch`
- Permissions: `contents: read`
- Separate from normal CI
- Uses the existing action implementation and configured repository secrets
- Does not echo secrets, JWTs, or installation tokens
- Does not enable shell tracing
- Is not triggered by fork pull requests
- Uses debug logging only through the action's redacted logger

Policy used for the live run:

- `security/psa-003-b02-policy.yml`
- Membership required for organization `Posture-Cybersecurity`
- Identity author verification enabled
- Signatures and domains delegated/not required for this authentication-focused run

## Workflow Run

- Workflow run URL: https://github.com/Posture-Cybersecurity/commit-trust-action/actions/runs/46542320992
- Result: `passed`
- Verified: `true`
- Commits evaluated: 1
- Failed commits: 0
- Required failures: 0

## Sanitized Logs

Relevant sanitized runner output:

```text
::info::Commit Trust starting {"version":"","event":"workflow_dispatch","repository":"Posture-Cybersecurity/commit-trust-action"}
::info::Commit Trust result {"result":"passed","commits":1,"failedCommits":0,"requiredFailures":0,"report":"/home/runner/work/commit-trust-action/commit-trust-action/_commit-trust/psa-003-b02/commit-trust-report.json"}
##[notice]Commit Trust passed for 1 commit(s).
```

Validation step output:

```json
{"result":"passed","enforcement":"enforce","engines":{"executed":["identity","membership"],"delegated":["signature","domain"]},"membership":[{"id":"membership.emanet1","status":"passed","code":"MEMBERSHIP_VERIFIED","detail":{"organization":"Posture-Cybersecurity","login":"emanet1","state":"active","role":"admin"}}],"errors":[]}
```

Job summary:

```text
Commit Trust — ✅ PASSED

Mode: enforce · Policy: security/psa-003-b02-policy.yml @ file
Repository: Posture-Cybersecurity/commit-trust-action · Event: workflow_dispatch · Commits: 1 (1 passed, 0 failed)
Commit discovery: commit_shas_input (1 commits)

Result    Passed    Failed    Warned    Skipped    Delegated    Unavailable
All checks 3         0         0         1          2            0

Commit      Subject                                 Author    Signature                Identity  Domain  Membership  Result
cf608d3a1d57 docs: close out PSA-002 branch cleanup  emanet1   VERIFICATION_UNAVAILABLE ✅        —       ✅          ✅
```

## JWT Authentication Result

The live run establishes that GitHub accepted the App JWT. The action only obtains an installation access token after GitHub validates the JWT signature, issuer, and lifetime. The subsequent membership API request succeeded, confirming that the JWT was accepted for authentication.

## Installation Token Acquisition Result

Installation token acquisition succeeded. The action obtained an installation access token for installation `187661813` and used it to create the membership-check client.

## API Operation Result

The installation token was used for a successful authorized API request:

- Endpoint: `/orgs/Posture-Cybersecurity/memberships/emanet1`
- Result: `MEMBERSHIP_VERIFIED`
- Organization: `Posture-Cybersecurity`
- Login: `emanet1`
- State: `active`
- Role: `admin`

## Credential Exposure Assessment

- The private key was passed only through `${{ secrets.COMMIT_TRUST_APP_PRIVATE_KEY }}`.
- GitHub's runner masked the private key, App ID, installation ID, and tokens.
- The action registered the private key, JWT, GitHub token, and installation token with the redactor.
- No JWT or installation token appeared in the inspected run logs.
- The validation step printed only a sanitized membership summary.
- The report contains no credentials or tokens.

## Remaining Limitations

- Debug-level API request lines are not visible in the default runner log because GitHub step debug logging was not enabled.
- The action does not cache or renew App JWTs or installation tokens across runs; each run obtains a new token.
- This validation verifies authentication and one authorized membership read. It does not validate every possible App permission or repository installation scope.
- This report does not declare production readiness or create a release tag.
